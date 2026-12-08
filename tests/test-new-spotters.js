// Fix 7 (8 Dec 2026): StarbaseInfos, VickiCocks15, Flight2Starship are trusted tier-2 sources, folded into the EXISTING x-first query.
// No extra call, no new timer, no raised cap. Frozen: fake fetch, no network.
"use strict";
const fs = require("fs"), path = require("path");
const S = require("../scripts/sources.js"), XF = require("../scripts/x-first.js");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("❌ " + m); } };
for (const h of ["StarbaseInfos", "VickiCocks15", "Flight2Starship"]) { const a = S.byHandle(h); ok(a && a.tier === 2 && !a.official && !a.predictOnly, `${h} is a trusted tier-2 source`); ok(h in S.roadAccounts() && S.roadAccounts()[h].tier === "trusted", `${h} is trusted for the Road`); ok(!a.id, `${h} has no id → no paid user lookup`); }
ok(S.audit().length === 0, `source list audit clean (${S.audit()})`);
// the one existing query now reads them
const urls = []; let calls = 0;
const fake = async (u) => { calls++; urls.push(u); return { ok: true, status: 200, json: async () => ({ data: [{ id: "2130300000000000001", text: "Road closure for Booster 23 roll to Pad 2, 12:00-16:00 CT", author_id: "9", created_at: "2026-12-08T11:00:00.000Z" }], includes: { users: [{ id: "9", username: "Flight2Starship", name: "F2S" }] }, meta: { newest_id: "2130300000000000001", result_count: 1 } }) }; };
(async () => {
  const r = await XF.fetchNewPosts({ token: "t", sinceId: "2130000000000000000", fetchFn: fake, postCard: (p, m, u) => ({ id: p.id, text: p.text, author: u[p.author_id] }) });
  const q = decodeURIComponent(new URL(urls[0]).searchParams.get("query"));
  ok(calls === 1 && urls.length === 1, `still ONE search/recent call per run when there is no next page (${calls})`);
  ok(/from:StarbaseInfos/.test(q) && /from:VickiCocks15/.test(q) && /from:Flight2Starship/.test(q) && /-is:reply/.test(q), "the three handles are in the same OR query");
  ok(q.length <= 512, `query is ${q.length} chars (X limit 512)`);
  ok((q.match(/from:/g) || []).length === S.handles().length, "query covers exactly the source list (watchdog audit)");
  ok(S.audit(q).length === 0, `watchdog audit of the live query is clean (${S.audit(q)})`);
  const src = fs.readFileSync(path.join(__dirname, "..", "scripts", "x-first.js"), "utf8");
  ok(/MAX_PAGES = 5/.test(src) && /MAX_POSTS = 40/.test(src) && /PAGE_SIZE = 100/.test(src), "caps unchanged: 5 pages, 100 per page, 40 classified");
  const wf = fs.readdirSync(path.join(__dirname, "..", ".github", "workflows")).map((f) => fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", f), "utf8")).join("\n");
  ok(!/Flight2Starship|VickiCocks15|StarbaseInfos/.test(wf), "no workflow / schedule change");
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
