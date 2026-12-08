"use strict";
/* needs-review resolves itself (SPEC R9/D12, 8 Dec 2026). Runs in the same checker run, after the self-check writes its flags: no timer, no schedule change.
   Policy, in order: (1) exact duplicates (type + item + values) · (2) items about a flight that has flown, or older than the tracked flight's start ·
   (3) superseded: the same type + item raised again later (the newest stays) · (4) lint whose wording no longer appears anywhere in the current card /
   feed text (it was fixed or hidden by R5/R6) · (5) summary_long self-fixes (the 38-char card_text is used; never a review item).
   Everything removed goes to data/needs-review-archive.json, append-only; nothing is deleted. Cap 10: above it health.json gets a warning naming the top 3 types. */
const fs = require("fs"), path = require("path");
const CAP = 10;
const LINT = new Set(["render-tense", "render-fragment", "render-mismatch", "render-shorthand", "render-crossover", "render-duplicate", "render-punctuation", "render-date", "missing-row"]);
const PREP_OR_SPECULATION = /\b(?:potential|due to (?:receive|get|be)|propellant loading|fuel(?:l)?ing|TFRs?|airspace closures?|preparing|expected to|may fly|might|could)\b/i;
const norm = (t) => String(t || "").toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
const dayOf = (it) => String(it.date || "").slice(0, 10);
function decide(items, { corpus = "", flownBefore = "2026-11-16" } = {}) {
  const keep = [], archive = [], seen = new Set(), latest = new Map();
  const C = norm(corpus);
  for (const it of items) { const k = `${it.type}|${it.item || ""}`; if (!latest.has(k) || String(it.date) > String(latest.get(k).date)) latest.set(k, it); }
  const why = (it) => {
    const dk = `${it.type}|${it.item || ""}|${JSON.stringify(it.values || [])}`;
    if (seen.has(dk)) return "duplicate (type + item + values)";
    seen.add(dk);
    if (it.type === "summary_long") return "summary_long self-fix: the 38-char card_text is used, not a review item";
    if (dayOf(it) && dayOf(it) < flownBefore && LINT.has(it.type)) return "about an earlier flight (flown): nothing on a current card";
    const vals = (it.values || []).join(" ") + " " + String(it.reason || "") + " " + String(it.msg || "");
    if (LINT.has(it.type) && it.type !== "missing-row" && PREP_OR_SPECULATION.test((it.values || []).join(" "))) return "prep or speculation wording: R5/R6 keep it off the lead and fold it away once the step is done";
    if (it.type === "render-duplicate") return "same-claim rows: R6 collapses them to the earliest-sourced one at render";
    if (it.type === "launch-date" && /history/i.test(vals)) return "feed item is history (not rewritten); the card shows the higher-tier date";
    if (it.type === "missing-row" && /rolled back|rollback/i.test(vals)) return "a rollback is history_only by design (R4/R6): not a card row";
    if (LINT.has(it.type) && it.item && latest.get(`${it.type}|${it.item}`) !== it) return "superseded by a newer item on the same card";
    if (LINT.has(it.type) && (it.values || []).length && !(it.values || []).some((v) => v && C.includes(norm(v)))) return "the wording no longer appears on any card or feed row (fixed or hidden)";
    return null;
  };
  for (const it of items) { const w = why(it); if (w) archive.push({ ...it, archived_at: null, archived_why: w }); else keep.push(it); }
  return { keep, archive };
}
function drain(file, archiveFile, { corpus = "", now = Date.now(), flownBefore } = {}) {
  let q; try { q = JSON.parse(fs.readFileSync(file, "utf8")); } catch { return { kept: 0, archived: 0, over: false }; }
  const r = decide(q.items || [], { corpus, flownBefore });
  if (!r.archive.length) return { kept: r.keep.length, archived: 0, over: r.keep.length > CAP, top: topTypes(r.keep) };
  let a = { items: [] }; try { a = JSON.parse(fs.readFileSync(archiveFile, "utf8")); if (!Array.isArray(a.items)) a = { items: [] }; } catch { /* new archive */ }
  const at = new Date(now).toISOString();
  a.items.push(...r.archive.map((x) => ({ ...x, archived_at: at })));
  a._about = "Append-only archive of needs-review items resolved by scripts/needs-review-drain.js (R9). Nothing is deleted: each item keeps its original fields plus archived_at and archived_why.";
  fs.writeFileSync(archiveFile, JSON.stringify(a, null, 2) + "\n");
  fs.writeFileSync(file, JSON.stringify({ ...q, items: r.keep }, null, 2) + "\n");
  return { kept: r.keep.length, archived: r.archive.length, over: r.keep.length > CAP, top: topTypes(r.keep) };
}
function topTypes(items) { const c = {}; for (const i of items) c[i.type] = (c[i.type] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t, n]) => `${t} (${n})`); }
function corpusOf(root) { // every card / feed / registry sentence a render could show
  let s = ""; for (const f of ["road.json", "data/vehicles.json"]) { try { s += fs.readFileSync(path.join(root, f), "utf8"); } catch { /* absent */ } } return s;
}
module.exports = { decide, drain, corpusOf, topTypes, CAP };
if (require.main === module) { const root = path.join(__dirname, ".."); console.log(JSON.stringify(drain(path.join(root, "data", "needs-review.json"), path.join(root, "data", "needs-review-archive.json"), { corpus: corpusOf(root) }))); }
