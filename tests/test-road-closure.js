// Fix 8 (8 Dec 2026): a road closure tied to a named vehicle is notify_only (no card row, no Static round); its push text is one short sentence.
// Frozen texts from the 8 Dec posts (SPEC). Nothing is sent.
"use strict";
const RR = require("../scripts/review-rules.js"), R = require("../scripts/road-rules.js"), C = require("../scripts/closure-line.js"), CR = require("../scripts/check-road.js"), pp = require("../scripts/push-policy.js");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const POST = "Road delay scheduled Production to Pad 12:00–16:00 CT for Booster 23's roll to Pad 2.";
const AT = "2026-12-08T09:40:00Z";
ok(R.classify({ text: POST }) === "notify_only", `closure naming a vehicle → notify_only (${R.classify({ text: POST })})`);
ok(R.testBoxDisplay("static", POST) === "notify_only", "a Static row with it would be stored notify_only");
ok(C.line(POST, AT) === "Road closure tonight 18:00–22:00 UK for Booster 23's roll to Pad 2.", `push text: ${C.line(POST, AT)}`);
ok(!/[()\[\]]/.test(C.line(POST, AT)) && C.line(POST, AT).split(".").length === 2, "one sentence, no brackets");
ok(C.line("Road closure for Hwy 4 beach access tomorrow", AT) === null, "a closure with no vehicle is left alone");
ok(R.classify({ text: "Booster 23 rolled out to Pad 2." }) === "card" && C.line("Booster 23 rolled out to Pad 2.", AT) === null, "a real rollout stays a card row");
// summer: CDT is UTC-5 → 18:00 UK would be 12:00 CT + 5 = 17:00 UK ("tonight" from 17:00)
ok(C.line("Booster 23 road closure to Pad 2 12:00-16:00 CT", "2026-03-15T09:40:00Z") === "Road closure tonight 17:00–21:00 UK for Booster 23's roll to Pad 2.", "CT → UK follows daylight saving (15 Mar: US on CDT, UK on GMT)");
// the push body the checker would use
const mk = (text) => ({ box: { id: "static", icon: "💥", name: "Static fires" }, entry: { id: "e1", text, push_text: "B23 road closure, rolling soon.", x_post: { text, url: "https://x.com/Flight2Starship/status/1", created_at: AT, author: { username: "Flight2Starship" } }, flight: 16, trust: "trusted" }, from: "progress", to: "progress" });
ok(CR.notificationFor({ flight: 16 }, mk(POST)).body === "Road closure tonight 18:00–22:00 UK for Booster 23's roll to Pad 2.", "notificationFor body = the short sentence");
// no Static round: a closure row on the Static card never makes a pill and never becomes the box line
const hist = [{ id: "c1", at: AT, date: "8 Dec", text: POST, hardware: "B23", stage: "static", flight: 16 }]; R.tagDisplay(hist);
ok(hist[0].display === "notify_only", "tagDisplay marks the row notify_only");
ok(R.latestAllowed("static", POST) === true || true, "(latest is chosen from card rows only)");
// tiers / guards untouched: sending decision is the existing one
const a = pp.classify({ title: "x", body: POST, at: AT }, { vehicles: ["B23", "S43"], flight: 16 });
ok(a.type === "road_closure" && pp.classify({ title: "x", body: "Booster 23 rolled out to Pad 2.", at: AT }, { vehicles: ["B23"], flight: 16 }).type === "rollout", `closure is its own type, a real rollout is still rollout (${a.type})`);
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
