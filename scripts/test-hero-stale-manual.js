/* PREVIEW (full-app) Phase 9: the hero date gate prefers the Launch Library In Flight time over a stale (earlier) manual T-0,
   before any checker run; a later manual T-0 beats a lagging Launch Library NET (Tusk, on 6b7abe2). Offline: app.js helpers
   evaluated in node, stubbed checker run (dry, no dispatch), no network, nothing sent or committed.
   APP_PATH=<app.js> / MA_PATH=<mission-alert.js> run it against another version (e.g. 6b7abe2) to show the unfixed behaviour. */
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0";
global.fetch = async () => { throw new Error("network blocked (test)"); };
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const src = fs.readFileSync(process.env.APP_PATH ? path.resolve(process.env.APP_PATH) : path.join(ROOT, "app.js"), "utf8");
const MA = require(process.env.MA_PATH ? path.resolve(process.env.MA_PATH) : "./mission-alert.js");
const hs = src.indexOf("// --- hero-lines helpers"), he = src.indexOf("// --- end live-complete helpers ---");
const bo = src.slice(src.indexOf("function boxOverrides("), src.indexOf("function roadLiftedOff("));
let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
// effectiveStatus stub like the browser's: a Go flight whose T-0 has passed reads as "inflight" by the clock. The date gate must
// still NOT let such a Go override a manual T-0 (only Launch Library's own In Flight does).
const H = eval(`(() => {\nconst scrub = (s) => s; const noCreditRepeat = (s) => s;\nconst effectiveStatus = (f, t) => (f.status === "confirmed" && Date.parse(f.date) <= t ? "inflight" : f.status);\n${bo}\n${src.slice(hs, he)}\nreturn { heroMissionLines, heroLiftoffMs };})()`);
const T = (hm) => Date.parse(`2026-12-01T${hm}Z`), iso = (ms) => new Date(ms).toISOString();
const POST = "Super Heavy booster performed safe abort and splashed down off Starbase.";
function road(manualIso, postIso, form = "liftoff_actual") {
  const a = { flight: 16, abort: {}, dispatched: {}, events: [{ key: "booster_soon", t_plus: "00:01:35" }], overrides: {}, liftoff_actual: null, liftoff_source: null };
  if (form === "liftoff_actual" || form === "both") { a.liftoff_actual = manualIso; a.liftoff_source = "manual"; }
  if (form === "override" || form === "both") a.overrides.liftoff_actual = manualIso;
  return { flight: 16, vehicles: ["B23", "S43"], mission_alerts: a, mission_updates: {}, rejected_lines: [],
    feed_items: [{ id: "abort-post", kind: "news", body: POST, at: postIso, flight: 16, src: "@SpaceX" }] };
}
const hero = (r, f, now) => H.heroMissionLines(r, 16, f, now)[0] || "";
const splash = (t) => /splashed down|safe abort/i.test(t);
const results = {};
const rec = (k, v) => { results[k] = v; console.log(`   ${k}: ${JSON.stringify(v)}`); };
(async () => {
  const NOW = T("12:21:00");
  // 1. Tusk's before-checker-run case: stale manual 12:00, Launch Library In Flight 12:20, abort post 12:10 → hero empty NOW
  for (const form of ["liftoff_actual", "both"]) {
    const r = road(iso(T("12:00:00")), iso(T("12:10:00")), form), f = { n: 16, status: "inflight", date: iso(T("12:20:00")) };
    const h = hero(r, f, NOW); rec(`1 [${form}] stale 12:00 / LL In Flight 12:20 / post 12:10, before checker`, { hero: h, gate: iso(H.heroLiftoffMs(r, 16, f, NOW)) });
    check(!splash(h), `1 [${form}] before any checker run: stale manual 12:00, LL In Flight 12:20, abort post 12:10 → hero empty (got "${h}")`);
    check(H.heroLiftoffMs(r, 16, f, NOW) === T("12:20:00"), `1 [${form}] date gate uses the LL In Flight 12:20, not the stale 12:00`);
  }
  // 2. Lagging Launch Library: correct manual 12:20, LL In Flight still 12:00 (lagging), abort post 12:10 → manual 12:20 wins
  {
    const r = road(iso(T("12:20:00")), iso(T("12:10:00"))), f = { n: 16, status: "inflight", date: iso(T("12:00:00")) };
    const h = hero(r, f, NOW); rec("2 manual 12:20 / lagging LL 12:00 / post 12:10, before checker", { hero: h, gate: iso(H.heroLiftoffMs(r, 16, f, NOW)) });
    check(!splash(h) && H.heroLiftoffMs(r, 16, f, NOW) === T("12:20:00"), `2 lagging LL 12:00 never replaces a correct later manual 12:20 in the date gate; hero empty (got "${h}")`);
    // and the checker does not replace it either, so the hero stays right after the checker run
    await MA.syncFromChecker({ road: r, current: { n: 16, status: "inflight", date: iso(T("12:00:00")) }, prev: {}, now: NOW, dispatch: async () => {}, writeRoad: () => {} });
    const h2 = hero(r, f, NOW); rec("2 after checker run", { liftoff_actual: r.mission_alerts.liftoff_actual, source: r.mission_alerts.liftoff_source, hero: h2 });
    check(r.mission_alerts.liftoff_actual === iso(T("12:20:00")) && r.mission_alerts.liftoff_source === "manual" && !splash(h2), `2 checker keeps the manual 12:20 against a lagging LL 12:00; hero still empty (got ${r.mission_alerts.liftoff_actual}, "${h2}")`);
  }
  // 3. within 2 min the manual T-0 wins: manual 12:00:00, LL In Flight 12:01:50 (110 s), post 12:00:20 (after manual, before LL-60 s)
  {
    const r = road(iso(T("12:00:00")), iso(T("12:00:20"))), f = { n: 16, status: "inflight", date: iso(T("12:01:50")) };
    const h = hero(r, f, NOW); rec("3 manual 12:00 / LL In Flight 12:01:50 / post 12:00:20", { hero: h, gate: iso(H.heroLiftoffMs(r, 16, f, NOW)) });
    check(H.heroLiftoffMs(r, 16, f, NOW) === T("12:00:00") && splash(h), `3 LL within 2 min (110 s) → manual 12:00 wins (gate ${iso(H.heroLiftoffMs(r, 16, f, NOW))}, post after it shown)`);
  }
  // 4. Go / Hold / TBD / TBC (also Go past its T-0, which the browser's clock reads as in flight) never override a manual T-0
  for (const [st, label] of [["confirmed", "Go"], ["hold", "Hold"], ["tbc", "TBD"], ["net", "TBC"]]) {
    const r = road(iso(T("12:00:00")), iso(T("12:10:00"))), f = { n: 16, status: st, date: iso(T("12:20:00")) };
    const g = H.heroLiftoffMs(r, 16, f, NOW); rec(`4 ${label} NET 12:20, manual 12:00`, { gate: iso(g) });
    check(g === T("12:00:00"), `4 ${label} with NET 12:20 does not override the manual 12:00 in the date gate (gate ${iso(g)})`);
  }
  // 5. a bare liftoff ISO string (status unknown) and another flight's In Flight never override a manual T-0
  { const r = road(iso(T("12:00:00")), iso(T("12:10:00")));
    check(H.heroLiftoffMs(r, 16, iso(T("12:20:00")), NOW) === T("12:00:00"), "5 bare liftoff string does not override the manual T-0");
    check(H.heroLiftoffMs(r, 16, { n: 17, status: "inflight", date: iso(T("12:20:00")) }, NOW) === T("12:00:00"), "5 another flight's In Flight does not override the manual T-0"); }
  // 6. no manual T-0 at all: unchanged fallback to the Launch Library liftoff (Phase 4 rule)
  { const r = road(null, iso(T("12:10:00"))); r.mission_alerts.liftoff_actual = null;
    check(H.heroLiftoffMs(r, 16, { n: 16, status: "inflight", date: iso(T("12:20:00")) }, NOW) === T("12:20:00"), "6 no liftoff_actual → LL In Flight liftoff (fallback unchanged)"); }
  // 7. after the checker run (stale case) road.json is fixed too and the hero stays empty
  { const r = road(iso(T("12:00:00")), iso(T("12:10:00")), "both"), f = { n: 16, status: "inflight", date: iso(T("12:20:00")) };
    await MA.syncFromChecker({ road: r, current: { n: 16, status: "inflight", date: iso(T("12:20:00")) }, prev: {}, now: NOW, dispatch: async () => {}, writeRoad: () => {} });
    const h = hero(r, f, NOW);
    check(r.mission_alerts.liftoff_actual === iso(T("12:20:00")) && !(r.mission_alerts.overrides || {}).liftoff_actual && !splash(h), `7 after the checker: liftoff_actual 12:20, override cleared, hero empty (got "${h}")`); }
  fs.writeFileSync(process.env.OUT || path.join(require("os").tmpdir(), "hero-stale-manual-results.json"), JSON.stringify(results, null, 1));
  console.log(`${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline — nothing fetched, sent or committed)`);
  process.exit(fail ? 1 : 0);
})();
