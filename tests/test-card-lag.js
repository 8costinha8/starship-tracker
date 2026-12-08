// 8 Dec 2026 (SPEC R8, lag grade): a card whose lead is older than a relevant trusted post that is ALREADY in our data (registry card events, review-sources) and is not on the card
// is a health item. No X read, no timer, no push. Frozen inputs only; the live files are used for one "runs without reading anything new" check.
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
globalThis.RoadRules = require("../scripts/road-rules.js");
const CH = require("../scripts/card-health.js");
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
const NOW = Date.parse("2026-12-08T14:00:00Z");
const card = (id, lead, o = {}) => ({ flight: 16, post: { id, cat: { name: "x" }, done: !!o.done, h: { text: lead, card_text: lead, at: o.at === undefined ? "2026-12-08T10:00:00Z" : o.at, url: o.url || "https://x.com/a/status/1", updates: (o.rows || []).map((r) => ({ text: r.text, url: r.url })) } } });
const post = (o = {}) => ({ vehicle: "B23", box: "static", at: Date.parse("2026-12-08T13:18:54Z"), url: "https://x.com/NASASpaceflight/status/2130291028787957961", text: "Booster 23 rolled out to Pad 2.", src: "@NASASpaceflight", ...o });
const lag = (c, posts) => CH.grade([c], { now: NOW, posts }).filter((i) => /^lag:/.test(i.issue));
// unit
const hit = lag(card("rtf-static-B23", "Booster 23 preparing for static fire testing ahead of Flight 16."), [post()]);
ok(hit.length === 1 && hit[0].card === "F16 rtf-static-B23" && hit[0].evidence_url === post().url && /@NASASpaceflight, 8 Dec 13:18 UK/.test(hit[0].issue), `newer post than the lead is a lag item: ${JSON.stringify(hit.map((i) => i.issue))}`);
ok(!/[()\[\]]/.test(hit[0].issue), "the item text has no brackets");
ok(lag(card("rtf-static-B23", "x", { at: "2026-12-08T13:30:00Z" }), [post()]).length === 0, "a lead newer than the post: no lag");
ok(lag(card("rtf-static-B23", "x", { rows: [{ text: "y", url: post().url }] }), [post()]).length === 0, "the post is already a row on the card: no lag");
ok(lag(card("rtf-static-B23", "x", { url: post().url + "?s=20" }), [post()]).length === 0, "the post is the lead (link with a query string): no lag");
ok(lag(card("rtf-static-B23", "x", { rows: [{ text: "Booster 23 rolled out to Pad 2." }] }), [post()]).length === 0, "the same claim text is already on the card: no lag");
ok(lag(card("rtf-static-B23", "x", { done: true }), [post()]).length === 0, "a completed card is not behind");
ok(lag(card("rtf-static-B23", "x", { at: null }), [post()]).length === 0, "the lead's own time is unknown: never guessed");
ok(lag(card("rtf-static-S43", "x"), [post()]).length === 0 && lag(card("rtf-cryo-B23", "x"), [post()]).length === 0, "another vehicle's or another category's post never counts");
ok(lag(card("launch_date-1", "Flight 16 estimated NET 16 Dec"), [post()]).length === 0, "Launch date cards are not graded for lag");
ok(CH.grade([card("rtf-static-B23", "x")], { now: NOW }).every((i) => !/^lag:/.test(i.issue)), "no posts supplied: the lag grade is off (nothing guessed)");
const prior = [{ card: "F16 rtf-static-B23", issue: hit[0].issue, first_seen: "2026-12-08T13:40:00.000Z" }];
ok(CH.grade([card("rtf-static-B23", "x")], { now: NOW, posts: [post()], prior }).find((i) => /^lag:/.test(i.issue)).first_seen === "2026-12-08T13:40:00.000Z", "first_seen is kept from the earlier run");
// the data sources: registry card events and trusted, un-hedged review-sources posts, last 72 h only
const root = fs.mkdtempSync(path.join(os.tmpdir(), "lag-"));
fs.mkdirSync(path.join(root, "data"));
const ev = (o) => ({ id: "e" + Math.random(), type: "rollout", text: "Booster 23 rolled out to Pad 2.", at: "2026-12-08T13:18:54.000Z", display: "card", url: "https://x.com/a/status/10", src: "@a", ...o });
fs.writeFileSync(path.join(root, "data", "vehicles.json"), JSON.stringify({ vehicles: { B23: { id: "B23", events: [ev({}), ev({ id: "n", display: "notify_only", url: "https://x.com/a/status/11" }), ev({ id: "b", backfill: true, url: "https://x.com/a/status/12" }), ev({ id: "o", at: "2026-12-01T00:00:00.000Z", url: "https://x.com/a/status/13" }), ev({ id: "s", type: "static_fire", text: "Booster 23 completed a static fire.", url: "https://x.com/a/status/14" })] } } }));
const src = (o) => ({ kind: "x_post", tier: "2", handle_or_outlet: "RGVaerialphotos", published_utc: "2026-12-08T12:00:00.000Z", url: "https://x.com/RGVaerialphotos/status/20", text: "Ship 43 completed its second cryo test.", ...o });
fs.writeFileSync(path.join(root, "data", "review-sources.json"), JSON.stringify({ sources: [src({}), src({ url: "https://x.com/r/status/21", text: "Ship 43 is preparing for a static fire." }), src({ url: "https://x.com/r/status/22", text: "Ship 43 and Booster 23 completed cryo tests." }), src({ url: "https://x.com/r/status/23", tier: "3" }), src({ url: "https://x.com/r/status/24", published_utc: "2026-12-01T00:00:00.000Z" })] }));
const lp = CH.lagPosts(root, { now: NOW });
ok(lp.filter((q) => q.vehicle === "B23" && q.box === "pad" && /status\/10$/.test(q.url)).length === 1 && lp.filter((q) => q.vehicle === "B23" && q.box === "static" && /status\/10$/.test(q.url)).length === 1, "a rollout card event counts for the Pad and the Static fires card");
ok(!lp.some((q) => /status\/1[1-3]$/.test(q.url)), "notify_only, backfilled and older-than-72h registry events are not used");
ok(lp.some((q) => /status\/14$/.test(q.url) && q.box === "static"), "a static_fire card event counts for Static fires");
ok(lp.filter((q) => q.vehicle === "S43" && q.box === "cryo").length === 1 && /status\/20$/.test(lp.find((q) => q.vehicle === "S43").url), "a trusted un-hedged review-sources post counts once");
ok(!lp.some((q) => /status\/2[1-4]$/.test(q.url)), "hedged, two-vehicle, tier-3 and older-than-72h review-sources posts are not used");
fs.rmSync(root, { recursive: true, force: true });
// live files: nothing is fetched or written
const before = fs.readFileSync(path.join(__dirname, "..", "data", "health.json"), "utf8");
const live = CH.run(path.join(__dirname, ".."), { now: Date.now() });
ok(Array.isArray(live.items) && fs.readFileSync(path.join(__dirname, "..", "data", "health.json"), "utf8") === before, "run() on the live files reads data only and writes nothing");
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
