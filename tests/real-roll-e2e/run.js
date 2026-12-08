// Offline run of the real Road checker (scripts/check-road.js run()) on a copy of the frozen fixture tests/fixtures/real-roll/.
// Usage: node tests/real-roll-e2e/run.js <tree> <road|starship-news> [now-iso]
// No network (global fetch throws; run under `unshare -rn`), no sends (deps.push only records), nothing committed.
"use strict";
process.env.CHECKER_FORCE = "1"; process.env.PUSH_SHADOW = "0";
const path = require("path");
const T = path.resolve(process.argv[2]) + path.sep, kind = process.env.E2E_KIND || process.argv[3] || "road", nowIso = process.argv[4] || "2026-12-08T19:15:00Z";
global.fetch = async (u) => { throw new Error("offline: blocked fetch " + u); };
const CR = require(T + "scripts/check-road.js");
const ID = process.env.E2E_ID || "2999000000000000001";
const posts = JSON.parse(process.env.E2E_POSTS || "null") || [{ id: ID, at: "2026-12-08T19:10:00.000Z", text: `Booster 23 has rolled out to Pad 2 for its static fire test ahead of Flight 16. #${ID}` }];
const users = [{ id: "10", username: "NASASpaceflight", name: "NSF" }];
const xPage = { ok: true, status: 200, json: async () => ({ data: posts.map((p) => ({ id: p.id, author_id: "10", created_at: p.at, text: p.text })), meta: { newest_id: ID }, includes: { users, media: [] } }) };
const verdict = Object.assign({}, process.env.E2E_INFERRED ? { inferred: true } : {}, kind === "road" ? { kind: "road", stage: "pad", hardware: "B23", text: "Booster 23 rolled out to Pad 2.", event: "rollout", phase: "completed" }
  : { kind: "starship-news", stage: null, hardware: "B23", text: "Booster 23 rolled out to Pad 2.", event: "rollout", phase: "completed" });
const ask = async (prompt) => { const ids = [...prompt.matchAll(/^(\d+)\. @\S+ \S+ \[[^\]]*\]: .*?#(\d+)/gm)]; return { entries: ids.map((m) => ({ item: +m[1], kind: "skip", stage: null, hardware: null, text: null, reason: "x", ...(m[2] === ID ? verdict : {}) })) }; };
let stored = { seen: [], news: { seen: [], pending: [], sent: [], count: 0, day: "2026-12-08" }, xFirst: { sinceId: "2130291028787957961", seen: [] }, lastRun: "2026-12-08T19:00:00.000Z" };
if (process.env.E2E_STORED) stored = JSON.parse(process.env.E2E_STORED);
const sent = [];
const deps = { loadState: async () => JSON.parse(JSON.stringify(stored)), saveState: async (s) => { stored = JSON.parse(JSON.stringify(s)); }, push: async (n) => { sent.push(n); return { tokens: 0, success: 0, failure: 0 }; } };
(async () => {
  await CR.run({ xFirst: true, mode: "dry-run", review: false, roadPath: T + "road.json", appJsPath: T + "app.js", deps, sources: [], commit: (f, m) => console.log(`(commit skipped) ${m}`), now: () => Date.parse(nowIso), next: null, xToken: "fake",
    askXFirst: ask, askNews: async (prompt) => process.env.E2E_NEWS_PUSH ? [...prompt.matchAll(/^(\d+)\. \[/gm)].map((m) => ({ item: +m[1], push: true, headline: process.env.E2E_NEWS_PUSH, story: "e2e" })) : [], askDates: async () => [], xFetch: async () => xPage, watchdog: false, coverage: false });
  console.log("SENT via deps.push:", sent.length, JSON.stringify(sent.map((n) => [n.title, n.body])));
  console.log("STORED", JSON.stringify(stored));
})().catch((e) => { console.error("ERR", e.stack); process.exit(1); });
