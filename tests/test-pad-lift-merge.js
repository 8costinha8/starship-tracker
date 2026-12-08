// SPEC D10 (8 Dec 2026): the three F16 Pad activity · Ship 43 rows that report one chopstick lift show as ONE row. Display only; stored rows untouched.
"use strict";
const fs = require("fs"), path = require("path");
globalThis.RoadRules = require("../scripts/road-rules.js");
const R = globalThis.RoadRules, { appFns } = require("../scripts/app-fns-test-helper.js");
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const rows = () => [
  { text: "The chopsticks lifted Ship 43 to the top of the tower.", at: "2026-10-27T10:00:00Z", date: "27 Oct", url: "https://x.com/a/status/2" },
  { text: "Ship 43 airborne on the chopsticks.", at: "2026-10-27T09:00:00Z", date: "27 Oct", url: "https://x.com/a/status/3" },
  { text: "Ship 43 rolled to Pad 2 for chopstick tests.", at: "2026-10-26T09:00:00Z", date: "26 Oct", url: "https://x.com/a/status/4" },
];
const input = rows(), out = R.tidyRows(input, {});
ok(out.length === 1 && out[0].text === "Ship 43 lifted on the chopsticks at Pad 2." && out[0].date === "27 Oct" && out[0].url === "https://x.com/a/status/2", `three lift rows → one row: ${JSON.stringify(out.map((r) => [r.date, r.text]))}`);
ok(JSON.stringify(input) === JSON.stringify(rows()), "the stored rows are not edited");
ok(!/[()\[\]]/.test(out[0].text), "no brackets");
ok(R.tidyRows(rows().slice(0, 1), {}).length === 1 && R.tidyRows(rows().slice(0, 1), {})[0].text === rows()[0].text, "a single lift row is left exactly as written");
const mixed = [{ text: "SpaceX completed pusher testing with Ship 43.", at: "2026-10-28T10:00:00Z" }, ...rows()];
const m = R.tidyRows(mixed, {});
ok(m.length === 2 && m[0].text.startsWith("SpaceX completed pusher") && /lifted on the chopsticks/.test(m[1].text), "other rows are kept and keep their order");
ok(R.tidyRows([{ text: "Ship 44 airborne on the chopsticks." }, { text: "Ship 43 rolled to Pad 2 for chopstick tests." }], {}).length === 1, "two lift rows merge (even from different posts)");
ok(R.tidyRows([{ text: "Chopsticks work continues at Pad 2." }, { text: "Ship 43 airborne on the chopsticks." }], {}).length === 2, "a chopstick row that is not a lift/roll is not merged");
// rendered card (live road.json, a ceiling not an exact count): no Road card shows two chopstick-lift rows
globalThis.RoadRules = R;
const road = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "road.json"), "utf8"));
appFns(["rtfRows"], (A) => {
  let on = false, worst = 0, s43 = null;
  for (const x of A.rtfRows(road).rows) { if (x.section) { on = x.section.n === road.flight; continue; } if (!on || !x.post) continue; const n = ((x.post.h.updates || []).filter((u) => /chopstick/i.test(u.text) && /lift|airborne|roll/i.test(u.text))).length; worst = Math.max(worst, n); if (x.post.id === "rtf-pad-S43") s43 = x.post; }
  ok(worst <= 1, `no rendered Road card has two chopstick-lift rows (max ${worst})`);
  ok(s43 && (s43.h.updates || []).length <= 1, `F16 Pad · Ship 43 renders ${s43 && (s43.h.updates || []).length} row(s) (was 3)`);
  // the frozen pin (fixtures/live-pin-bc6b193): at most one lift row. Where the lift row says what the headline says it folds into the headline's covered posts (test-trip-live.js checks no post is lost)
  const pin = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "fixtures", "live-pin-bc6b193", "road.json"), "utf8")); let on2 = false, pc = null;
  for (const x of A.rtfRows(pin).rows) { if (x.section) { on2 = x.section.n === pin.flight; continue; } if (on2 && x.post && x.post.id === "rtf-pad-S43") pc = x.post.h; }
  ok(pc && (pc.updates || []).filter((u) => /chopstick/i.test(u.text)).length <= 1, `pinned road: Pad · Ship 43 shows at most one lift row (${pc && (pc.updates || []).map((u) => u.text.slice(0, 44))})`);
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
});
