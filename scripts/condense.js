/* Condensed, facts-only push / card text (8 Dec 2026, B23 audit fix 2; Bernardo: "I don't necessarily want my app to have the posts exact
   words but rather a condensed view of what's actually relevant in short and clear sentence").
   - fullText(apiJson): the re-read uses the FULL note_tweet text; a long post is never cut at 280 characters.
   - sameText(a, b): a truncation of the same post (280-char cut, 700-char source_text slice, trailing ellipsis) is NOT an edit.
   - unsupported(line, source): speculative words in a line that the source post does not contain ("awaiting static fire slot").
   - safeLine(...): the first candidate that is one short sentence, has no brackets, adds no speculation, and is not empty:
       the writer's line -> a clause cut from the post -> the card wording -> the post's first sentence. Never an empty body.
   Pure functions, no network. */
"use strict";
const norm = (s) => String(s || "").replace(/https?:\/\/\S+/g, " ").replace(/[\u2026]|\.{3}/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
const fullText = (j) => { const d = (j && j.data) || {}; const nt = d.note_tweet && d.note_tweet.text; return nt || d.text || null; };
function sameText(a, b) {
  const x = norm(a), y = norm(b);
  if (!x || !y) return x === y;
  if (x === y) return true;
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  return s.length >= 40 && l.startsWith(s.replace(/\s+\S*$/, "")); // the shorter text is the longer one cut short (drop its last, possibly cut, word)
}
const SPEC = ["awaiting", "waiting", "slot", "expected", "ready for", "planned", "likely", "probably", "soon", "imminent", "about to", "preparing", "set to", "should", "hopefully", "presumably", "may", "might", "could", "temporary", "until"];
const stem = (w) => w.trim();
function unsupported(line, source) {
  const L = String(line || "").toLowerCase() + " ", S = " " + String(source || "").toLowerCase() + " ";
  const has = (txt, w) => new RegExp("(?:^|[^a-z])" + stem(w).replace(/ /g, "\\s+") + "(?:[^a-z]|$)").test(txt);
  return SPEC.filter((w) => has(L, w) && !has(S, w));
}
const clean = (t) => String(t || "").replace(/https?:\/\/\S+/g, " ").replace(/#\w+|@\w+/g, " ").replace(/[()\[\]{}]/g, " ").replace(/\s+/g, " ").trim();
const sentences = (t) => clean(t).split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);
const VEH = /\b(?:booster|ship|starship|super heavy)\s*\d{1,3}\b|\b[BS]\d{2}\b/i;
const HEDGED = /\b(?:may|might|could|possibly|perhaps|likely|probably|hopefully|speculat\w*|rumou?r\w*|unclear|guess|seems?|appears?)\b/i;
const DANGLING = /\b(?:atop|on|to|at|in|of|for|from|with|by|into|onto|and|the|a|an|that|which)\s*$/i;
const FILLER = /\s*,?\s*(?:just |only )?(?:a few|a couple of|several) (?:hours|minutes|days) ago\b/i;
const sentence = (s) => { s = clean(s).replace(/\s+([.,;:!?])/g, "$1").replace(/[\s,;:-]+$/, ""); return s ? (/[.!?]$/.test(s) ? s : s + ".") : ""; };
function clauseLine(text) {
  for (const sen of sentences(text)) {
    if (HEDGED.test(sen)) continue;
    const parts = sen.split(/\s*(?:,\s*(?:but|while|and)|;|\bbut\b|\bthat\b|\bwhich\b)\s*/i).map((p) => p.replace(FILLER, "").trim());
    const c = parts.find((p) => VEH.test(p) && p.split(/\s+/).length >= 5 && !DANGLING.test(p.replace(/[.!?]+$/, "")) && !HEDGED.test(p));
    if (c) return sentence(c.charAt(0).toUpperCase() + c.slice(1));
  }
  return "";
}
const ok = (line, source) => { const s = String(line || "").trim(); return !!s && s.length <= 140 && !/[()\[\]]/.test(s) && (s.match(/[.!?](?:\s|$)/g) || []).length <= 1 && unsupported(s, source).length === 0; };
function safeLine({ line, source, card }) {
  const tried = [];
  for (const [how, cand] of [["writer", line], ["clause", clauseLine(source)], ["card", card], ["first sentence", (sentences(source).find((x) => VEH.test(x) && !HEDGED.test(x)) || sentences(source)[0] || "")]]) {
    const c = sentence(cand);
    if (c && !/[()\[\]]/.test(String(cand)) && ok(c, source)) return { line: c, how, tried };
    tried.push(how);
  }
  const win = (() => { const t = clean(source), m = VEH.exec(t); if (!m) return ""; let w = t.slice(m.index).split(/[.;]|,\s*(?:but|while|and)\b/)[0].replace(FILLER, "").split(/\s+/).slice(0, 10).join(" "); while (DANGLING.test(w)) w = w.replace(/\s*\S+$/, ""); return w; })();
  const last = sentence(card) || sentence(win) || "Update from the source post.";
  return { line: last.replace(/[()\[\]]/g, ""), how: "last resort", tried };
}
module.exports = { fullText, sameText, unsupported, clauseLine, safeLine, ok, sentences };
