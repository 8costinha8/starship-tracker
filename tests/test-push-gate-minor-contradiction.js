/* PREVIEW (full-app) p19c (Scripto 18:33 UK, from Gauge's p19 review check): only a contradiction of an earlier MILESTONE
   push takes push-gate's immediate Correction path. A post contradicting a MINOR push is held, re-read and corroborated;
   a missing / unclassifiable prior row fails closed onto the hold path. Offline: nothing fetched or sent.
   node tests/test-push-gate-minor-contradiction.js */
process.env.PUSH_SHADOW = "0"; process.env.PUSH_TIERS = "0";
const path = require("path");
const gate = require(path.join(__dirname, "..", "scripts", "push-gate.js"));
let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
const V = ["B22", "S42"], t = Date.parse("2026-10-29T07:15Z");
const sent = (body, at, extra = {}) => ({ title: "x", body, at, sent_at: at, verdict: "sent", ...extra });
const heads = { title: "🏗️ Pad activity · Flight 15", body: "Ship 42 heads to launch site after tests.", at: "2026-10-29T07:03:21Z",
  url: "https://x.com/RGVaerialphotos/status/2115701002095755563", source_text: "Ship 42 and the tiled barrel section have arrived back at the launch site." };
const prodBack = { title: "🚀 Starship", body: "Ship 42 has arrived back at the production site.", at: "2026-10-29T07:04:29Z", url: "https://x.com/RGVaerialphotos/status/2115701286096277589" };
const minorProd = "Ship 42 is at Mega Bay 2.";
const histMinor = () => [sent(minorProd, "2026-10-29T06:30:00Z", { key: "S42|transport|29 Oct" })];
const s = (g) => `action=${g.action} correction=${!!g.correction} big=${!!g.big}${g.n && g.n.title ? ` title=${g.n.title}` : ""}${g.reason ? ` reason=${g.reason}` : ""}`;
(async () => {
  // (a) minor push, then 'heads to launch site' → hold (not big, not Correction); after the hold → re-read, sends with its own title
  const st = { pending: [] }; let reads = 0;
  const a1 = await gate.evaluate({ ...heads }, { history: histMinor(), state: st, now: t, vehicles: V });
  check(a1.action === "hold" && !a1.correction && !a1.big && st.pending.length === 1, `(a) contradicting a MINOR push ('${minorProd}') → held, not big, not a Correction (${s(a1)}; pending ${st.pending.length})`);
  const a2 = await gate.evaluate({ ...heads }, { history: histMinor(), state: st, now: t + 15 * 60000, vehicles: V, refetch: async () => { reads++; return heads.source_text; } });
  check(a2.action === "send" && !a2.correction && a2.n && a2.n.title === heads.title, `(a) after the hold → sends with its original title, not 'Correction' (${s(a2)})`);
  check(reads === 1 && !st.pending.length, `(a) the source post was re-read once before sending, pending cleared (re-reads ${reads}, pending ${st.pending.length})`);
  // (b) a second trusted source corroborates → sends at once, not as a Correction
  const b = await gate.evaluate({ ...heads }, { history: histMinor(), state: { pending: [] }, now: t, vehicles: V,
    seenPosts: [{ text: "Ship 42 rolling to the launch site now", created_at: "2026-10-29T07:00Z", url: "https://x.com/LabPadre/status/1" }] });
  check(b.action === "send" && !b.correction && !/^Correction/.test((b.n && b.n.title) || "") && /second trusted/.test(b.reason || ""), `(b) second trusted source → sends at once, not a Correction (${s(b)})`);
  // (c) contradiction of an earlier rollout MILESTONE push (production-site case) → immediate Correction, big
  const c = await gate.evaluate({ ...prodBack }, { history: [sent(heads.body, heads.at, { key: "S42|rollout|29 Oct" })], state: { pending: [] }, now: t, vehicles: V });
  check(c.action === "send" && c.correction && c.big && /^Correction/.test((c.n && c.n.title) || ""), `(c) contradicting a rollout MILESTONE push → immediate Correction, big (${s(c)})`);
  // (d) missing / unclassifiable prior row → fails closed onto the hold path
  const d1 = await gate.evaluate({ ...heads }, { history: [sent("", "2026-10-29T06:30:00Z")], state: { pending: [] }, now: t, vehicles: V });
  check(d1.action === "hold" && !d1.correction && !d1.big, `(d) prior row with an empty body → hold, no Correction (${s(d1)})`);
  const d2 = await gate.evaluate({ ...heads }, { history: [{ title: "x", at: "2026-10-29T06:30:00Z", sent_at: "2026-10-29T06:30:00Z", verdict: "sent" }], state: { pending: [] }, now: t, vehicles: V });
  check(d2.action === "hold" && !d2.correction && !d2.big, `(d) prior row with no body at all → hold, no Correction (${s(d2)})`);
  const d3 = await gate.evaluate({ ...prodBack }, { history: [sent("Ship 42 spotted.", "2026-10-29T06:50:00Z", { key: "S42|other|29 Oct" })], state: { pending: [] }, now: t, vehicles: V });
  check(d3.action === "hold" && !d3.correction && !d3.big, `(d) prior row that doesn't classify as a milestone → hold, no Correction (${s(d3)})`);
  console.log(`\n${pass} passed, ${fail} failed (offline — nothing fetched or sent)`); process.exit(fail ? 1 : 0);
})();
