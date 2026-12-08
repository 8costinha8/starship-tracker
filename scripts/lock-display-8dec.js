"use strict";
/* 8 Dec 2026: the checker re-derived `display` from the text on its 13:35 run and flipped 14 backfilled history rows (B22/S42/B23/S43) and the corrected 4 Dec B24 row
   from history_only back to card / notify_only. This one-off restores those 15 tags and sets display_locked so tagDisplay leaves them alone. Never edits text. Idempotent. */
const fs = require("fs"), path = require("path");
const IDS = new Set(["fv-8d00801834"]);
function run(file, ids) {
  const reg = JSON.parse(fs.readFileSync(file, "utf8")); let n = 0;
  for (const v of Object.values(reg.vehicles || {})) for (const e of v.events || []) if (ids.has(e.id) && (e.display !== "history_only" || e.display_locked !== true)) { e.display = "history_only"; e.display_locked = true; n++; }
  if (n) fs.writeFileSync(file, JSON.stringify(reg, null, 2) + "\n");
  return n;
}
module.exports = { run };
if (require.main === module) { const f = path.join(__dirname, "..", "data", "vehicles.json"); const ids = new Set([...IDS, ...process.argv.slice(2)]); console.log(`${run(f, ids)} event(s) locked`); }
