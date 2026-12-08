/* 8 Dec 2026, B23 audit fix 2 (Bernardo yes, 12:29 UK; item 9 folded in): the re-read uses the FULL note_tweet text, a truncation is not an edit,
   and the push / card text is one short sentence of the post's own facts (no speculation, no brackets), never empty.
   Frozen real example: RGVaerialphotos 8 Dec 10:00 (352 characters, tests/fixtures/push-condensed/rgv-ringwall.json). Offline, nothing is sent.
   node tests/test-push-condensed.js */
"use strict";
const fs = require("fs"), path = require("path"), Module = require("module");
const ROOT = path.join(__dirname, "..");
const C = require(path.join(ROOT, "scripts/condense.js"));
const fx = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/push-condensed/rgv-ringwall.json"), "utf8"));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log(`✅ ${m}`); } else { fail++; console.log(`❌ ${m}`); } };
const FULL = fx.full_text, CUT = FULL.slice(0, 280), CARD = fx.card_text;
ok(FULL.length > 280, `the real post is ${FULL.length} characters, longer than the 280 that plain "text" returns`);
// full text
ok(C.fullText({ data: { text: CUT, note_tweet: { text: FULL } } }) === FULL, "re-read returns the note_tweet text when there is one");
ok(C.fullText({ data: { text: "short post" } }) === "short post", "re-read returns text for a short post");
// truncation is not an edit
ok(C.sameText(CUT, FULL) && C.sameText(FULL, CUT), "the 280-character cut of the post is the same post, not an edit");
ok(C.sameText(FULL.slice(0, 200) + "...", FULL) && C.sameText(FULL, FULL.slice(0, 700)), "an ellipsis cut and the 700-character source slice are the same post");
ok(!C.sameText(FULL, FULL.replace("Booster 23", "Booster 24")), "a real change of wording is still an edit");
ok(!C.sameText("Booster 23 rolled to the launch site now ok", "Booster 23 rolled to the production site now ok"), "a short post that really changed is still an edit (the 29 Oct launch site → production site case)");
// gate: a long post, held and released, is not 'edited' and keeps its body
process.env.PUSH_SHADOW = "0"; process.env.PUSH_TIERS = "0"; delete process.env.PUSH_GUARDS;
const gate = require(path.join(ROOT, "scripts/push-gate.js"));
const hist = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/b23-gate-flight/notifications.json"), "utf8")).pushes;
const n = { title: "💥 Static fires · Flight 16", body: fx.push_body_before, at: "2026-12-08T10:00:05Z", url: "https://x.com/RGVaerialphotos/status/2130240992095744105", source_text: FULL, author: "RGVaerialphotos", visible: { where: "road", box: "static", id: "x-2130240992095744105" } };
async function run(refetchText) {
  const st = { pending: [] }; let t = Date.parse("2026-12-08T10:05:00Z"), g;
  for (let i = 0; i < 4; i++) { g = await gate.evaluate(n, { history: hist, state: st, now: t + i * 900000, seenPosts: [], vehicles: ["B23", "S43"], flight: 16, refetch: async () => refetchText }); if (g.action !== "hold") break; }
  return g;
}
(async () => {
  const g1 = await run(CUT);
  ok(g1.action === "send" && !g1.edited, `gate: the 280-character re-read of the long post is not an edit (${g1.action}, edited=${g1.edited})`);
  ok(g1.n.body === fx.push_body_before, "gate: the push body is kept as it was (not rewritten, not emptied)");
  // (old code) the same gate without the truncation rule calls the 280-character re-read an edit
  { const f = path.join(ROOT, "scripts/push-gate.js"), m = new Module(f, module); m.filename = f; m.paths = Module._nodeModulePaths(path.dirname(f));
    m._compile(fs.readFileSync(f, "utf8").replace(' && !require("./condense.js").sameText(t, n.source_text)', ""), f);
    const st = { pending: [] }; let g; for (let i = 0; i < 4; i++) { g = await m.exports.evaluate(n, { history: hist, state: st, now: Date.parse("2026-12-08T10:05:00Z") + i * 900000, seenPosts: [], vehicles: ["B23", "S43"], flight: 16, refetch: async () => CUT }); if (g.action !== "hold") break; }
    ok(g.edited === true, `OLD code: the 280-character re-read WAS called an edit (edited=${g.edited}), the bug`); }
  const g2 = await run(FULL.replace("Booster 23", "Booster 24"));
  ok(g2.action === "send" && g2.edited === true, `gate: a real edit is still detected (edited=${g2.edited})`);
  // condensed, facts-only line
  ok(C.unsupported(fx.push_body_before, FULL).join() === "awaiting,slot", `"${fx.push_body_before}" adds words the post does not say: ${C.unsupported(fx.push_body_before, FULL).join(", ")}`);
  const sl = C.safeLine({ line: fx.push_body_before, source: FULL, card: CARD });
  ok(sl.line === fx.push_body_after && sl.how === "card", `AFTER: "${sl.line}" (from the ${sl.how} wording)`);
  ok(C.ok(sl.line, FULL), "the line is one short sentence, no brackets, no speculation");
  const w = C.safeLine({ line: "Booster 23 was placed on a transport ringwall at the production site.", source: FULL, card: CARD });
  ok(w.how === "writer" && /placed on a transport ringwall/.test(w.line), "a clean writer line is kept as it is");
  const br = C.safeLine({ line: "Booster 23 placed on ringwall (production site).", source: FULL, card: CARD });
  ok(br.how !== "writer" && !/[()]/.test(br.line), `a line with brackets is replaced (${br.how}: ${br.line})`);
  // writer fails: never empty
  for (const [label, line, card] of [["no writer line, card wording", "", CARD], ["no writer line, no card wording", "", ""], ["writer line empty string of spaces", "   ", CARD]]) {
    const r = C.safeLine({ line, source: FULL, card }); ok(!!r.line && r.line.length > 0 && r.line.length <= 140 && !/[()\[\]]/.test(r.line) && C.unsupported(r.line, FULL).length === 0, `rewrite failure (${label}) → "${r.line}" (${r.how})`);
  }
  // the speculation in the post itself is never copied
  ok(!/may simply|temporary storage|until Pad 2/.test(C.safeLine({ line: "", source: FULL, card: "" }).line), "speculation from the post (may simply be relocating ... until Pad 2 is ready) is never copied into the line");
  // the real checker code carries the full re-read and the fallback
  const src = fs.readFileSync(path.join(ROOT, "scripts/check-road.js"), "utf8");
  ok(/tweet\.fields=text,note_tweet,edit_history_tweet_ids/.test(src) && /CONDENSE\.fullText\(j\)/.test(src), "check-road.js re-reads with note_tweet and uses the full text");
  ok(/CONDENSE\.safeLine\(\{ line, source: text/.test(src), "check-road.js rewrite goes through safeLine (never an empty body)");
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
