// 8 Dec 2026 (Bernardo): a Launch date card reads "Flight NN estimated NET D Mon" while estimated, "Flight NN NET D Mon" once official; no
// "unofficial", no photo; month-only statements read "Flight NN estimated NET <Month>". Display only; stored text untouched. Run-twice guard.
"use strict";
const fs = require("fs"), path = require("path");
const { appFns } = require("../scripts/app-fns-test-helper.js");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
appFns(["launchDateLine", "feedBody", "dateOnlyCard", "asLaunchDatePost", "launchDateCat"], (F) => {
  const L = F.launchDateLine;
  ok(L("Flight 16 estimated NET 16 Dec · unofficial", 16, false) === "Flight 16 estimated NET 16 Dec", `F16 estimated: ${L("Flight 16 estimated NET 16 Dec · unofficial", 16, false)}`);
  ok(L("Flight 16 estimated NET 16 Dec · unofficial", 16, true) === "Flight 16 NET 16 Dec", "official → 'Flight 16 NET 16 Dec'");
  ok(L("NET 16th Dec", 16, false) === "Flight 16 estimated NET 16 Dec" || L("NET 16 Dec", 16, false) === "Flight 16 estimated NET 16 Dec", "a bare 'NET 16 Dec' gets its flight and 'estimated'");
  ok(L(L("Flight 16 estimated NET 16 Dec · unofficial", 16, false), 16, false) === "Flight 16 estimated NET 16 Dec", "run twice: idempotent");
  ok(L("Flight 17 estimated NET January", 17, false) === "Flight 17 estimated NET January", "month-only line is left exactly as written (no invented day)");
  ok(L("SpaceX is targeting a launch soon", 16, false) === "SpaceX is targeting a launch soon", "text with no NET date is untouched");
  const p = { id: "d", cat: { id: "date" }, flight: 16, h: { text: "Flight 16 estimated NET 16 Dec · unofficial", card_text: "Flight 16 estimated NET 16 Dec · unofficial", x_text: "Flight 16 estimated NET 16 Dec · unofficial" } };
  const q = F.asLaunchDatePost(p, { flight: 16 });
  ok(q.h.card_text === "Flight 16 estimated NET 16 Dec" && p.h.card_text.endsWith("unofficial"), "card text changes on screen, the stored text is not edited");
  { const f = { id: "launch_date-x", kind: "launch_date", body: "Flight 16 estimated NET 16 Dec · unofficial", flight: 16 };
    ok(F.feedBody(f, { flight: 16 }) === "Flight 16 estimated NET 16 Dec" && f.body.endsWith("unofficial"), "8 Dec: a launch_date feed body shows without 'unofficial' (stored text untouched)");
    ok(F.feedBody({ kind: "news", body: "Ship 43 fired." }, { flight: 16 }) === "Ship 43 fired.", "other feed bodies are untouched");
    ok(F.feedBody(f, { flight: 16, official_date: "2026-12-16" }) === "Flight 16 NET 16 Dec", "official date: no 'estimated'");
    const live = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "road.json"), "utf8")).feed_items.filter((x) => x.kind === "launch_date");
    ok(live.length > 0 && live.every((x) => !/unofficial/i.test(F.feedBody(x, { flight: x.flight }))), "no launch_date feed item on the live road.json renders 'unofficial'"); }
  const app0 = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  ok(/feedBody\(f, road\) : f\.body\) : \(typeof feedBody/.test(app0) && /line: typeof feedBody === "function" \? feedBody\(f, road\)/.test(app0), "the Updates feed and the Flight log use feedBody for feed items");
  const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  ok(/const noPhoto = isRoadLaunchDatePost\(p\)/.test(app) && /noPhoto \? null : mo \?/.test(app), "FeedPost: a Launch date card never renders a photo");
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
});
