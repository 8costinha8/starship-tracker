/* PREVIEW (full-app) test: compact "what / when" wording on past-flight (Flight Log) Road boxes, incl. F16-style sentences.
   Offline, pure: evaluates app.js's own past-compact helpers. Display-only; the upcoming Road card never calls them. */
const fs = require("fs"), path = require("path");
const src = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error("missing " + a); return src.slice(i, j); };
const code = [cut("const PAST_DAY = ", "// Dates and lines for the Full stack"), cut("function pastFlightSources(", "function pastDateInText("), cut("const PAST_MONTHS = ", "// --- past-road helpers")].join("\n");
const F = new Function(code + "\nreturn { pastCompactWhat, pastCompactTiers };")();
let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
// F16 as it would look in the Flight Log (archive[16]): summary texts as today's live F16 card lines, dates from real F16 entries
const road = { archive: { 16: { entries: [
  { box: "cryo", text: "Ship 43 completed two cryo proof tests at Massey's.", date: "26 Oct", when: Date.parse("2026-10-26T12:00:00Z") },
  { box: "static", text: "Booster 23 completed a 33-engine static fire.", date: "2 Dec", when: Date.parse("2026-12-02T12:00:00Z") },
  { box: "static", text: "Ship 43 fired all six engines.", date: "4 Dec", when: Date.parse("2026-12-04T12:00:00Z") } ] } } };
const cases = [
  ["cryo", "Ship 43", "Ship 43 completed two cryo proof tests at Massey's.", "Two rounds of Cryo tests\nCompleted by October"],
  ["static", "Booster 23", "Booster 23 completed a 33-engine static fire.", "33-engine static fire\nCompleted by December"],
  ["static", "Ship 43", "Ship 43 fired all six engines.", "All six engines fired\nCompleted by December"],
];
const out = [];
for (const [box, vehicle, text, want] of cases) {
  const t = F.pastCompactTiers(road, 16, { box, vehicle, text });
  out.push({ text, tiers: t });
  check(t && t[0] === want, `${text} → ${JSON.stringify(t && t[0])}`);
  check(t && t.every((x) => x.split("\n").length <= 2), "two lines max at every tier");
}
// F14 / F15 lines already shipped stay the same
check(F.pastCompactWhat("cryo", "Ship 42 completed two back-to-back cryo proof tests, then its third.", "Ship 42")[0] === "Three rounds of Cryo tests", "F15 Ship 42 cryo unchanged");
check(F.pastCompactWhat("static", "Booster 22 completed a full-duration 33-engine static fire on Pad 2.", "Booster 22")[0] === "Full-duration 33-engine static fire", "F15 Booster 22 static unchanged");
check(F.pastCompactWhat("cryo", "Booster 22 completed its first full cryo test.", "Booster 22")[0] === "First full Cryo test", "F15 Booster 22 cryo unchanged");
// no date → keep the live wording (never invented)
check(F.pastCompactTiers({ archive: { 16: { entries: [] } } }, 16, { box: "static", vehicle: "Ship 43", text: "Ship 43 fired all six engines." }) === null, "no real date → no compact line (live wording kept)");
// in-progress / unknown wording → no compact line
check(F.pastCompactWhat("raptor", "Engine installation under way since 26 Oct.", "Ship 43") === null, "in-progress wording is never reworded as complete");
// Safety (Tusk, on 8bb79cd): planned / preparing / scrubbed / aborted / in-progress updates must never become a compact
// "… / Completed by <month>" line. Exact examples plus close variants. Each must return no compact line (live wording kept).
const NOT_DONE = [
  ["cryo", "Ship 44", "Ship 44 is preparing for two cryo proof tests"],
  ["static", "Booster 23", "Booster 23 preparing for a 33-engine static fire"],
  ["static", "Booster 23", "Booster 23's 33-engine static fire was scrubbed."],
  ["static", "Ship 43", "Ship 43 fired all six engines but the static fire was aborted early."],
  ["static", "Booster 23", "Booster 23 33-engine static fire aborted early."],
  ["cryo", "Ship 44", "Ship 44 will undergo two cryo proof tests at Massey's."],
  ["cryo", "Booster 24", "Booster 24 is scheduled for two cryo proof tests."],
  ["cryo", "Ship 44", "Ship 44 began two cryo proof tests at Massey's."],
  ["cryo", "Ship 44", "Two cryo proof tests planned for Ship 44."],
  ["static", "Booster 23", "Booster 23 is set to attempt a 33-engine static fire."],
  ["static", "Booster 23", "Road closed ahead of Booster 23's 33-engine static fire."],
  ["static", "Ship 43", "Ship 43 static fire of all six engines scrubbed."],
  ["static", "Ship 43", "Ship 43 fired all six engines in a short static fire that was aborted."],
  ["raptor", "Ship 43", "Engine installation under way since 26 Oct."],
  ["raptor", "Booster 23", "Booster 23 is having all 33 Raptors installed."],
  // the modal “may” (uncertainty) still blocks, also next to the month May
  ["raptor", "Ship 43", "Engines may be installed by 18 May"],
  ["raptor", "Ship 43", "Ship 43 may have all engines installed by May"],
  ["static", "Booster 23", "Booster 23 may complete a 33-engine static fire."],
  ["cryo", "Ship 43", "Ship 43 completed two cryo proof tests but may need a third."],
];
const roadD = { archive: { 17: { entries: NOT_DONE.map(([box, , text], i) => ({ box, text, date: "20 Nov", when: Date.parse("2026-11-20T12:00:00Z") + i })) } } };
for (const [box, vehicle, text] of NOT_DONE) {
  const w = F.pastCompactWhat(box, text, vehicle), t = F.pastCompactTiers(roadD, 17, { box, vehicle, text });
  out.push({ text, what: w, tiers: t });
  check(w === null && t === null, `not done → no compact line: "${text}"${t ? ` (got ${JSON.stringify(t[0])})` : ""}`);
}
// Month May (Scripto, Phase 7): the month name must not block compaction — a completed line dated in May compacts exactly
// like the same line dated in October. Only the modal “may” blocks (cases above).
const roadM = (date, iso) => ({ archive: { 18: { entries: [{ box: "raptor", text: "x", date, when: Date.parse(iso) }] } } });
for (const [text, date, iso, month] of [
  ["Engines installed by 18 May", "18 May", "2026-05-18T12:00:00Z", "May"],
  ["Engines installed by 18 May 2026", "18 May", "2026-05-18T12:00:00Z", "May"],
  ["Engines installed by 18 Oct", "18 Oct", "2026-10-18T12:00:00Z", "October"], // control: same line, another month
]) {
  const t = F.pastCompactTiers(roadM(date, iso), 18, { box: "raptor", vehicle: "Ship 43", text });
  out.push({ text, tiers: t });
  check(t && t[0] === `Engine installation\nCompleted by ${month}`, `completed line dated in ${month} compacts: "${text}" → ${JSON.stringify(t && t[0])}`);
}
check(F.pastCompactWhat("raptor", "Engines installed by May", "Ship 43") !== null, "“installed by May” (month, no day) is not blocked by the month name");
// Every live F14 / F15 past box still compacts (the summaries in road.json)
try {
  const live = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "road.json"), "utf8"));
  for (const n of ["14", "15"]) for (const it of ((live.archive[n] || {}).summary || {}).items || []) {
    if (!["cryo", "raptor", "static"].includes(it.box)) continue;
    const t = F.pastCompactTiers(live, n, it);
    check(!!t, `F${n} ${it.vehicle} ${it.box} still compact: ${JSON.stringify(t && t[0])}`);
  }
} catch (e) { console.log("(road.json not present: live F14/F15 check skipped)"); }
console.log(JSON.stringify(out, null, 1));
console.log(`${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline)`);
process.exit(fail ? 1 : 0);
