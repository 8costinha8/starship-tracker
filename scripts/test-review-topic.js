/* Review-sources topic rule (30 Nov 2026): replay of the 15:01 UK leak, where an FAA airport "Traffic Report" X post
   (2127413834294214756) was stored in data/review-sources.json. Offline: frozen fixture, no X/API call, temp store only.
   The trust check below is check-road.js isTrustedReviewSource's URL path (trustForUrl → official/trusted), which is the
   line that admitted the post. Expected: (a) the leak is rejected, (b) real Starship / Starbase sources are kept,
   (c) near-misses (Starbase traffic / road closure naming a vehicle or a pad event) are kept,
   (d) anchor rule: generic event words alone (static fire, cryo) don't admit other companies' articles; Starbase-local authors (RGVaerialphotos, Blobifie, TrackingTheSB) count with an event / site word;
   a pad name next to LC-n / Launch Complex (Rocket Lab) is not an anchor;
   (e) Super Heavy preceded by another vehicle/company name (Spectrum Super Heavy, Isar ... Super Heavy) is not an anchor;
   real Super Heavy B23 / Super Heavy Booster 23 and "Super frosty Super Heavy! Booster 23..." stay kept.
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
const ISAR_TWEET = "Isar Aerospace unveils 50-ton reusable Spectrum Super Heavy, targets 2031 debut.";
const ISAR_ARTICLE = "Isar Aerospace has unveiled Spectrum Super Heavy, a 101-meter launch vehicle designed to deliver 50\u2026 com . Isar Aerospace has unveiled Spectrum Super Heavy, a 101-meter launch vehicle designed to deliver 50 metric tons to low Earth orbit in a reusable configuration. The announcement takes the Munich-based company from small launch vehicles into the heavy-lift class. If it flies as planned, the vehicle would offer more than double the low Earth orbit capacity of Europe\u2019s Ariane 6. Isar revealed the rocket on Monday, Nov. 30, at the inauguration of its new headquarters near Munich. A first test flight is targeted for 2031. Spectrum Heavy launch \u2013 Credit: Isar Aerospace Spectrum Super Heavy will be seven meters in diameter, with a reusable first stage. According to Isar , it will be powered by a full-flow staged-combustion engine architecture burning liquid oxygen and liquid methane, and will feature a steel tank structure. A launch animation released by Isar shows the vehicle in bare stainless steel, with two large fins near the top of the first stage and landing legs. Spectrum Heavy\u2019s grid fins \u2013 Credit: Isar Aerospace Isar has not yet detailed how the first stage will be recovered,";
const COLLEEN = "Super frosty Super Heavy!\n\nBooster 23 is currently undergoing cryogenic testing at Masseys today. @NASASpaceflight | https://t.co/tPjkWXgBZC https://t.co/VtWjpL1KSB";
check(!RS.onTopic({ text: ISAR_TWEET, handle_or_outlet: "NASASpaceflight", url: "https://x.com/NASASpaceflight/status/2127388517944754194" }), "rejected: NASASpaceflight Isar Spectrum Super Heavy (2127388517944754194)");
check(!RS.onTopic({ text: ISAR_ARTICLE, handle_or_outlet: "NSF", url: "https://www.nasaspaceflight.com/2026/11/isar-50-ton-reusable-spectrum-super-heavy/" }), "rejected: NSF Isar Spectrum Super Heavy article (?p=116370)");
check(RS.onTopic({ text: "Super Heavy B23" }) && RS.onTopic({ text: "Super Heavy Booster 23" }), "kept: real Super Heavy B23 / Super Heavy Booster 23");
check(RS.onTopic({ text: COLLEEN, handle_or_outlet: "colleenadastra" }), "kept: colleenadastra Super frosty Super Heavy! Booster 23");
check(!RS.onTopic({ text: "Blue Origin compares New Glenn to Super Heavy" }), "rejected: Blue Origin compares New Glenn to Super Heavy");
check(RS.onTopic({ text: "Super Heavy B23 rolls to the pad" }), "kept: Super Heavy B23 rolls to the pad");
check(RS.onTopic({ text: "Super Heavy booster catch at Starbase" }), "kept: Super Heavy booster catch at Starbase");
check(RS.onTopic({ text: "Elon says Super Heavy B23 is stacked and ready to roll." }), "kept: Elon says Super Heavy B23 ...");
check(RS.onTopic({ text: "Gigabay Super Heavy B23 is being stacked this morning." }), "kept: Gigabay Super Heavy B23");
check(RS.onTopic({ text: "Raptor Super Heavy B23 completed a static fire." }), "kept: Raptor Super Heavy B23");
check(RS.onTopic({ text: "Starfactory Super Heavy B23 rolled out to the launch site." }), "kept: Starfactory Super Heavy B23");
check(RS.onTopic({ text: "FAA Super Heavy B23 is cleared for flight." }), "kept: FAA Super Heavy B23");
check(!RS.onTopic({ text: "NASA Super Heavy" }), "rejected: plain NASA Super Heavy");
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline — nothing fetched, sent or committed)`);
process.exit(fail ? 1 : 0);
