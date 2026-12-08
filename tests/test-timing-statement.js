// 8 Dec 2026: Musk / SpaceX timing statements (items: timing-statement rule, relative-date rule, flight-linking rule, fix 10, F17 Launch date card).
// Frozen fixtures only (vehicle-resolver/vehicles.json + a minimal road). Nothing is sent.
"use strict";
const fs = require("fs"), path = require("path");
const S = require("../scripts/statements.js"), NEWS = require("../scripts/news.js"), PS = require("../scripts/push-sync.js");
const { appFns } = require("../scripts/app-fns-test-helper.js");
const fleet = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "vehicle-resolver", "vehicles.json"), "utf8"));
const road0 = { flight: 16, vehicles: ["B23", "S43"], hardware_flights: { B23: 16, S43: 16 }, categories: [{ id: "date", name: "Launch date", icon: "🗓️", color: "#FFC93D", history: [] }], feed_items: [] };
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const MUSK = { title: "Elon Musk", text: "Starship launches from Cape Canaveral for the first time next month", url: "https://x.com/elonmusk/status/2130100684318290370", publishedAt: "2026-12-08T00:42:33.000Z", quoted_text: "Starship operations are coming to Florida, with the first Super Heavy booster headed to the Space Coast. Booster 24" };
const LINE = "Musk said Starship could launch from Cape Canaveral sometime next month, in January, which points to Flight 17 with Booster 24.";
const st = (it, r = road0) => S.statementFor(it, { road: r, fleet });
// timing-statement rule + flight-linking rule
const m = st(MUSK);
ok(m && m.line === LINE, `Musk line exact (${m && m.line})`);
ok(m.flight === 17 && m.vehicle === "B24" && m.via === "quoted post", "linked to Flight 17 / Booster 24 through the quoted post");
ok(!/[()\[\]]/.test(m.line) && !/NET/.test(m.line), "no brackets, no NET in the sentence");
const noQuote = st({ ...MUSK, quoted_text: "" });
ok(noQuote.flight === 17 && noQuote.vehicle === "B24", "no quote: the Florida launch site alone matches exactly one flight → 17");
ok(st({ title: "x", text: "Booster 24 and Ship 43 will ship next month", url: "https://x.com/elonmusk/status/1", publishedAt: "2026-12-08T10:00:00Z" }).flight === null, "two flights named (B24 → 17, S43 → 16) → unlinked");
// relative-date rule
ok(S.resolveTiming(S.findTiming("next month"), "2026-12-08T00:42:00Z").text === "in January", "8 Dec + next month → in January");
const dec = S.resolveTiming(S.findTiming("next month"), "2026-12-20T10:00:00Z"); ok(dec.month === 1 && dec.year === 2027, "a December post → January 2027");
ok(S.resolveTiming(S.findTiming("next week"), "2026-12-28T10:00:00Z").text === "the week of 4 Jan", `28 Dec + next week → the week of 4 Jan (${S.resolveTiming(S.findTiming("next week"), "2026-12-28T10:00:00Z").text})`);
const sx = st({ title: "SpaceX", text: "Starship Flight 17 launches in 3 weeks", url: "https://x.com/SpaceX/status/2", publishedAt: "2026-12-08T10:00:00Z" });
ok(sx && sx.line === "SpaceX said Starship Flight 17 could launch in 3 weeks, around 29 Dec.", `SpaceX in 3 weeks (${sx && sx.line})`);
ok(S.resolveTiming(S.findTiming("in the next few weeks"), "2026-12-08T10:00:00Z") === null, "'next few weeks' gets no invented date");
// month-only rule: lead; exact date wins
ok(m.lead === "Flight 17 estimated NET January", `month-only → "${m.lead}"`);
ok(sx.lead === "Flight 17 estimated NET December" || sx.lead == null || /^Flight 17 estimated NET /.test(sx.lead), "a dated-ish timing still leads with a month");
// fix 10: new statement notifies in one short sentence; the repeat stays silent; filed on the card
const reply = [{ item: 1, push: true, headline: "Starship could launch from Cape Canaveral next month.", story: "musk-next-month" }];
const run = (it) => NEWS.decideNews([it], reply, NEWS.freshNewsState(Date.parse("2026-12-08T01:00:00Z")), Date.parse("2026-12-08T01:00:00Z"), () => {}, { road: JSON.parse(JSON.stringify(road0)) });
const p = run({ key: "x1", ...MUSK, src: "Elon Musk", tier: "trusted" });
ok(p.length === 1 && p[0].body === LINE && p[0].statement && p[0].statement.lead === "Flight 17 estimated NET January", "decideNews push body is the statement sentence");
(async () => {
  const sent = [], send = async (n) => { sent.push(n.body); return { tokens: 1, success: 1, failure: 0 }; };
  const rd = JSON.parse(JSON.stringify(road0)); const logRows = [];
  const netBefore = JSON.stringify({ p: rd.predicted, o: rd.official_date, c: rd.categories });
  const np = PS.addFeedItem(rd, p[0]);
  ok(rd.feed_items[0].statement === true && rd.feed_items[0].statement_lead === "Flight 17 estimated NET January" && rd.feed_items[0].statement_flight === 17 && rd.feed_items[0].flight === 17, "filed on the F17 card data");
  const r1 = await PS.sendPush(np, { road: rd, send, logRows, history: [], gate: { state: {}, seenPosts: [] }, shadow: false, guards: false, now: () => Date.parse("2026-12-08T01:01:00Z") });
  ok(r1.verdict === "sent" && sent.length === 1 && sent[0] === LINE && r1.statement_key === "statement|f17|in january", `new statement pushes once (${r1.verdict})`);
  ok(sent[0].split(". ").length === 1 && sent[0].length <= 140, "one short sentence");
  const rep = (run({ key: "x2", ...MUSK, url: "https://x.com/SpaceX/status/9", title: "SpaceX", text: "Starship launches from Cape Canaveral for the first time next month", src: "SpaceX", tier: "official" }));
  const np2 = PS.addFeedItem(rd, { ...rep[0], at: "2026-12-08T09:00:00.000Z" });
  const r2 = await PS.sendPush(np2, { road: rd, send, logRows, history: logRows.slice(), gate: { state: {}, seenPosts: [] }, shadow: false, guards: false, now: () => Date.parse("2026-12-08T09:01:00Z") });
  ok(/^silent: repeat of an earlier statement/.test(r2.verdict) && sent.length === 1, `repeat of the same statement stays silent (${r2.verdict})`);
  ok(JSON.stringify({ p: rd.predicted, o: rd.official_date, c: rd.categories }) === netBefore, "no NET / date field / category touched");
  // the F17 Launch date card
  const road = JSON.parse(JSON.stringify(road0)); road.hardware_flights = { B23: 16, S43: 16, B24: 17, S44: 17 }; road.feed_items = [{ id: "news-musk", kind: "news", title: "🚀 Starship", body: LINE, url: MUSK.url, at: MUSK.publishedAt, date: "8 Dec", flight: 17, later_flight: true, statement: true, statement_key: "statement|f17|in january", statement_lead: "Flight 17 estimated NET January", statement_flight: 17 }];
  appFns(["upcomingFlight"], (F) => {
    const u = F.upcomingFlight(road, 17, fleet), c = u.posts.find((x) => x.id === "news-musk");
    ok(c && c.cat.id === "date" && c.h.text === "Flight 17 estimated NET January", `F17 Launch date card lead (${c && c.h.text})`);
    ok(c && c.stmtSt && c.stmtSt.text === "Estimated" && c.stmtSt.status === "progress", "Estimated pill");
    ok(c && (c.h.updates || [])[0] && c.h.updates[0].text === LINE && c.h.updates[0].url === MUSK.url, "the Musk line is the row under it, linking the X post");
    ok(c && !c.h.media_override && !c.h.x_post && !c.h.image, "no photo");
    ok(c && u.posts.filter((x) => x.cat.id === "date").length === 1, "exactly one Launch date card");
    // exact date replaces the month-level lead: a dated Launch date feed item for F17 keeps the statement as a plain headline card
    const road2 = JSON.parse(JSON.stringify(road)); road2.feed_items.push({ id: "news-date17", kind: "launch_date", title: "🗓️ Launch date", body: "Flight 17 NET 14 Jan", url: "", at: "2026-12-09T10:00:00Z", date: "9 Dec", flight: 17 });
    const u2 = F.upcomingFlight(road2, 17, fleet), dc = u2.posts.filter((x) => x.cat.id === "date" || x.cat.id === "feed-launch_date");
    ok(dc.length === 1 && /14 Jan/.test(dc[0].h.text) && !u2.posts.some((x) => x.id === "news-musk" && x.cat.id === "date"), `exact date replaces the month-level lead (${dc.map((x) => x.h.text)})`);
    console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
  });
})();
