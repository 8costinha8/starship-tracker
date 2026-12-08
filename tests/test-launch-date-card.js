// 8 Dec 2026 (Bernardo): a Launch date card reads "Flight NN estimated NET D Mon" while estimated, "Flight NN NET D Mon" once official; no
// "unofficial", no photo; month-only statements read "Flight NN estimated NET <Month>". Display only; stored text untouched. Run-twice guard.
"use strict";
const fs = require("fs"), path = require("path");
const { appFns } = require("../scripts/app-fns-test-helper.js");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
appFns(["launchDateLine", "dateOnlyCard", "asLaunchDatePost", "launchDateCat"], (F) => {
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
  const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  ok(/const noPhoto = isRoadLaunchDatePost\(p\)/.test(app) && /noPhoto \? null : mo \?/.test(app), "FeedPost: a Launch date card never renders a photo");
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
});
