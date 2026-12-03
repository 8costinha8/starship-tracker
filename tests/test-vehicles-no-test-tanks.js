/* Data guard: no event in data/vehicles.json may carry a dotted test-tank designator (S43.1, Ship 43.1, B18.1, Booster 18.1)
   under a real vehicle. 2 Dec 01:27 UK: S43 events/0 was "half of the cut-up S43.1 test tank was lifted out of its cage …".
   Offline, read-only.  node tests/test-vehicles-no-test-tanks.js */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = process.env.APP_ROOT ? path.resolve(process.env.APP_ROOT) : path.join(__dirname, "..");
const TA = require(path.join(ROOT, "scripts", "test-article.js"));
const reg = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "vehicles.json"), "utf8"));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log(`✅ ${m}`); } else { fail++; console.log(`❌ ${m}`); } };
const bad = [];
for (const v of Object.values(reg.vehicles || {})) (v.events || []).forEach((e, i) => { if (TA.firstTestArticle(e.text) || TA.firstTestArticle(e.key)) bad.push(`${v.id} events/${i}: ${e.text}`); });
ok(bad.length === 0, `no vehicles.json event names a dotted test tank (${bad.length ? bad.join(" | ") : "none"})`);
ok(!Object.keys(reg.vehicles || {}).some((k) => !/^[BS]\d+$/.test(k)), "every vehicle id is a plain B## / S##");
ok(Array.isArray(reg.vehicles.S43.events) && reg.vehicles.S43.events.every((e) => e.vehicle === "S43"), "S43 events (if any) all belong to S43");
ok(!JSON.stringify(reg).includes("2127937684199125459"), "the 2 Dec 01:27 test-tank post (2127937684199125459) is not filed anywhere in the registry");
console.log(`\n${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline — read-only)`);
process.exit(fail ? 1 : 0);
