/* PREVIEW (full-app) hold announcement (p16, 30 Nov). Pure helpers for check-flights.js; no network, nothing sent here.
   One push per hold, keyed hold:F<flightNumber>:<held T-0 ISO UTC> in the checker's sent-state record (state.pushKeys,
   carried forward like liftoffNotifiedFor / livestreamNotifiedFor). Text never gives a reason: "⚠️ Launch on hold" /
   "New time TBC". When a liftoff or a date change (scrub / new time) is due in the same run it wins and the hold key is
   marked suppressed (recorded, not sent), so a hold and a 🚧 never both go out for the same event. */
const HOLD_PUSH = Object.freeze({ title: "⚠️ Launch on hold", body: "New time TBC" });
const isoKey = (d) => { const t = Date.parse(d || ""); return Number.isFinite(t) ? new Date(t).toISOString().replace(/\.000Z$/, "Z") : String(d || ""); };
const holdKey = (n, heldT0) => `hold:F${Number(n)}:${isoKey(heldT0)}`;
const carryKeys = (prev) => ({ ...((prev && prev.pushKeys && typeof prev.pushKeys === "object") ? prev.pushKeys : {}) });
const isSent = (keys, k) => !!(keys && keys[k]);
// Which T-0 is held: the date Launch Library still shows (unchanged since last run) while its status is Hold.
const holdHere = (prev, current) => !!(prev && current && prev.n === current.n && current.raw === "Hold" && prev.date === current.date);
module.exports = { HOLD_PUSH, holdKey, isoKey, carryKeys, isSent, holdHere };
