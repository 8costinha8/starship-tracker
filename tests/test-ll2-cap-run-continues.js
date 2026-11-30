/* PREVIEW (full-app) p22 (Scripto 19:11 UK): a full Launch Library cap (10/rolling hour) must not skip the rest of a run.
   check-flights (Launch Library only — it has no X / news / media step): the run continues on the last good reading — hand-off,
   dead-man stamp, livestream reminder, mission-alert hook and the state save still run; only LL2-driven decisions are skipped
   (status / date changes, slip confirmation), with no "Launch Library unavailable" warning and the saved LL2 fields unchanged.
   check-road (where X, news and media live): a full cap doesn't stop a new X post becoming a card line + push.
   Offline: stubbed fetch / X / xAI, sim clock, in-memory stores, fake send. node tests/test-ll2-cap-run-continues.js */
process.env.PUSH_TIERS = "0"; process.env.PUSH_SHADOW = "0"; process.env.CHECKER_FORCE = "1";
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.resolve(process.env.LL2_CAP_RUN_ROOT || path.join(__dirname, ".."));
const LC = require(path.join(ROOT, "scripts", "ll2-cache.js")), CF = require(path.join(ROOT, "scripts", "check-flights.js"));
let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
const M = 60e3, H = 3600e3, iso = (t) => new Date(t).toISOString();
const LIST = "https://ll.thespacedevs.com/2.3.0/launches/upcoming/?search=Starship&limit=10&mode=list";
const L = (abbrev, net, prec = "SEC") => ({ name: "Starship | Flight 16", url: "mock://f16", net: iso(net), status: { abbrev }, net_precision: { abbrev: prec }, pad: { name: "Orbital Launch Pad 2" }, rocket: { configuration: { variant: "V3" } } });
// full cap; the cached reading is 9 min old (older than any reuse rule, so it is served only as the cap fallback)
const fullCap = (at, reading, ageMs = 9 * M) => LC.memoryStore({ calls: Array.from({ length: 10 }, (_, i) => iso(at - (i + 1) * 4 * M)), entries: { [LIST]: { at: iso(at - ageMs), json: JSON.stringify({ results: [reading] }) } }, backoffUntil: null });
async function cfRun({ at, prev, store, live }) {
  let saved = null, net = 0; const pushes = [], hooks = [], handoffs = [], logs = [];
  const deps = { now: () => at, ll2Store: store, fetchJson: async () => { net++; return { results: [live] }; }, loadState: async () => JSON.parse(JSON.stringify(prev)), saveState: async (s) => { saved = s; },
    push: async (n) => pushes.push(n), readAppJs: () => "const FLIGHTS = [\n];\n", writeAppJs: () => {}, commitAndPush: () => {}, writeStory: async () => ({ headline: "x" }), readRoad: () => ({}), flagReview: () => {},
    writeHandoff: (h) => handoffs.push(h), missionAlert: { sync: async (a) => hooks.push(a) }, stampRun: async () => {} };
  const lg = console.log; console.log = (...a) => logs.push(a.join(" ")); let res;
  try { res = await CF.run(deps); } finally { console.log = lg; }
  return { res, saved, net, pushes, hooks, handoffs, logs: logs.join("\n") };
}
(async () => {
  // A. slip pending (D1 → D2 seen once): a repeated cached reading at a full cap must NOT confirm it; a fresh second poll does
  { const at = Date.parse("2026-12-01T12:00:00Z"), D1 = Date.parse("2026-12-10T12:00:00Z"), D2 = Date.parse("2026-12-14T12:00:00Z");
    const prev = { n: 16, status: "net", raw: "TBC", date: iso(D1), pendingDate: iso(D2), precision: "DAY", checkedAt: iso(at - 15 * M), lastRunAt: iso(at - 15 * M) };
    const a = await cfRun({ at, prev, store: fullCap(at, L("TBC", D2, "DAY")), live: L("TBC", D2, "DAY") });
    check(a.net === 0 && a.pushes.length === 0, `A full cap, slip pending → no Launch Library call, no slip confirmation push (calls ${a.net}, pushes ${a.pushes.map((p) => p.title).join(", ") || "none"})`);
    check(a.saved && a.saved.date === iso(D1) && a.saved.pendingDate === iso(D2) && a.saved.checkedAt === iso(at), `A …the run still saves: checkedAt stamped, date stays ${a.saved && a.saved.date.slice(0, 10)}, pending ${a.saved && a.saved.pendingDate && a.saved.pendingDate.slice(0, 10)}`);
    check(!/unavailable/i.test(a.logs) && a.hooks.length === 1 && a.handoffs.length === 1, `A …no 'Launch Library unavailable' warning; mission-alert hook ran (${a.hooks.length}); hand-off written (${a.handoffs.length})`);
    // A2. outside the window the 8-min reuse can hand back the reading that set the pending date → also no confirmation
    const fresh = LC.memoryStore({ calls: [iso(at - 4 * M)], entries: { [LIST]: { at: iso(at - 4 * M), json: JSON.stringify({ results: [L("TBC", D2, "DAY")] }) } }, backoffUntil: null });
    const a2 = await cfRun({ at, prev, store: fresh, live: L("TBC", D2, "DAY") });
    check(a2.net === 0 && a2.pushes.length === 0 && a2.saved && a2.saved.pendingDate === iso(D2) && a2.saved.date === iso(D1), `A2 reused 4-min-old reading (8-min reuse, not a new poll) → no slip confirmation, still pending (pushes ${a2.pushes.length})`);
    const b = await cfRun({ at: at + 5 * M, prev: a.saved, store: LC.memoryStore(), live: L("TBC", D2, "DAY") });
    check(b.net === 1 && b.pushes.length === 1 && /delayed/i.test(b.pushes[0].title), `A control: the next tick with a cap slot → a real second poll → '${b.pushes[0] && b.pushes[0].title}'`); }
  // B. status change only in the cached reading (Go → Hold) at a full cap → no status push, saved status unchanged
  { const at = Date.parse("2026-12-05T09:00:00Z"), T0 = Date.parse("2026-12-05T12:00:00Z");
    const prev = { n: 16, status: "confirmed", raw: "Go", date: iso(T0), precision: "SEC", checkedAt: iso(at - 5 * M), lastRunAt: iso(at - 5 * M), livestreamNotifiedFor: iso(T0) };
    const a = await cfRun({ at, prev, store: fullCap(at, L("Hold", T0)), live: L("Hold", T0) });
    check(a.pushes.length === 0 && a.saved && a.saved.status === "confirmed" && a.saved.raw === "Go", `B full cap, cached reading says Hold → no status push, saved status stays Go (pushes ${a.pushes.length}, saved ${a.saved && a.saved.raw})`);
    const b = await cfRun({ at: at + 5 * M, prev: a.saved, store: LC.memoryStore(), live: L("Hold", T0) });
    check(b.pushes.length === 1 && /hold/i.test(b.pushes[0].title), `B control: with a slot → fresh read → '${b.pushes[0] && b.pushes[0].title}'`); }
  // C. a non-LL2-change push still goes out at a full cap: the T-60 livestream reminder (from the saved T-0)
  { const T0 = Date.parse("2026-12-05T12:00:00Z"), at = T0 - 50 * M;
    const prev = { n: 16, status: "confirmed", raw: "Go", date: iso(T0), precision: "SEC", checkedAt: iso(at - 5 * M), lastRunAt: iso(at - 5 * M) };
    const a = await cfRun({ at, prev, store: fullCap(at, L("Go", T0)), live: L("Go", T0) });
    check(a.net === 0 && a.pushes.length === 1 && /Livestream/.test(a.pushes[0].title) && a.saved && a.saved.livestreamNotifiedFor === iso(T0), `C full cap at T-50 min → livestream reminder still sent and recorded ('${a.pushes[0] && a.pushes[0].title}')`); }
  // D. check-road: X / news / media are here. A full shared cap doesn't stop a new X post → card line + push
  { const roadMod = require(path.join(ROOT, "scripts", "check-road.js"));
    const NOWR = Date.parse("2026-11-22T12:00:00Z"), ago = (h) => new Date(NOWR - h * 3600000).toISOString();
    const users = [{ id: "2", username: "SpaceX", name: "SpaceX" }];
    const page = (posts) => ({ ok: true, status: 200, json: async () => ({ data: posts, meta: { newest_id: posts[0] && posts[0].id }, includes: { users } }) });
    const ask = async (prompt) => ({ entries: [...prompt.matchAll(/^(\d+)\. @\S+ \S+ \[[^\]]*\]: /gm)].map((m) => ({ item: +m[1], kind: "mission-update", stage: null, hardware: null, text: "Flight 16 targets a catch of both stages", status: null, event: null, topic: "catch", attribution: "SpaceX", reason: "x" })) });
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "p22-road-"));
    const live = JSON.parse(fs.readFileSync(path.join(ROOT, "road.json"), "utf8")); delete live.mission_updates; live.flight = 16; live.vehicles = ["B23", "S43"]; live.mission_alerts = { flight: 16, liftoff_actual: null };
    const roadPath = path.join(tmp, "road.json"); fs.writeFileSync(roadPath, JSON.stringify(live)); fs.copyFileSync(path.join(ROOT, "app.js"), path.join(tmp, "app.js"));
    let stored = { seen: [], news: { seen: [], pending: [], sent: [], count: 0, day: "2026-11-22" }, xFirst: { sinceId: "100", seen: [] }, lastRun: ago(0.25) };
    const store = fullCap(NOWR, L("Go", NOWR + 72 * H)); const before = JSON.stringify(store.peek()); let llNet = 0;
    const realFetch = globalThis.fetch; globalThis.fetch = async (u) => { if (/thespacedevs/.test(String(u))) llNet++; throw new Error("network blocked (test)"); };
    const lg = console.log; console.log = () => {}; let r;
    try { r = await roadMod.run({ xFirst: true, mode: "dry-run", roadPath, appJsPath: path.join(tmp, "app.js"), sources: [], next: null, xToken: "fake", now: () => NOWR, askXFirst: ask, askNews: async () => [], askDates: async () => [],
      xFetch: async () => page([{ id: "403", author_id: "2", created_at: ago(0.5), text: "Flight 16 will attempt to catch both stages." }]), linkFetch: null, ll2Store: store,
      deps: { loadState: async () => JSON.parse(JSON.stringify(stored)), saveState: async (s) => { stored = JSON.parse(JSON.stringify(s)); }, push: async () => {} }, commit: () => {} }); }
    finally { console.log = lg; globalThis.fetch = realFetch; }
    const lines = (JSON.parse(fs.readFileSync(roadPath, "utf8")).mission_updates || {})[16] || [];
    check(r && !r.skipped && lines.length === 1 && (r.notifications || []).some((n) => n.title === "Flight 16 update"), `D check-road at a full cap: a new X post → card line + 'Flight 16 update' push (lines ${lines.length}, pushes ${(r && r.notifications || []).map((n) => n.title).join(", ") || "none"})`);
    check(llNet === 0 && JSON.stringify(store.peek()) === before, `D …and no Launch Library call, cap state untouched (calls ${llNet})`);
    fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log(`\n${pass} passed, ${fail} failed (offline — nothing fetched, sent or written)`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
