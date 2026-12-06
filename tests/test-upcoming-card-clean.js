/* 6 Dec (Bernardo, call via Cypher): the upcoming flight card
   B. text is never cut off mid-word ("Starlink grow…"): it fits, or ends at a whole word with "…"; no brackets,
      references or source attributions unless the credit is a major source (Elon Musk / SpaceX). Display-only.
   C. the radar sweep is always the bottom layer: under all content, and the 'Date to be confirmed' pill is opaque.
   Offline; the LL2 note text is frozen here. node tests/test-upcoming-card-clean.js */
"use strict";
const fs = require("fs"), path = require("path");
const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
let n = 0, fails = 0;
function check(ok, msg) { n++; if (ok) console.log("✅ " + msg); else { fails++; console.log("❌ " + msg); } }
const i = app.indexOf("function cleanHeroNote"), j = app.indexOf("function wordsToNumber");
const scrub = (s) => s; // the app's outlet scrub runs first; this test checks the new layer
const F = new Function("scrub", app.slice(i, j) + ";return { cleanHeroNote, upcomingNoBrackets, heroNoteFit, HERO_NOTE_MAX };")(scrub);
// frozen LL2 Flight 16 note, as live on 6 Dec
const LL2 = "16th test flight of the two-stage Starship launch vehicle and 5th flight of Starship V3. 3rd Starship flight to deploy Starlink satellites (Starlink Group 31-3) into Low Earth Orbit.";
const out = F.cleanHeroNote(LL2);
check(out === "16th test flight of the two-stage Starship launch vehicle and 5th flight of Starship V3. 3rd Starship flight to deploy Starlink satellites into Low Earth Orbit.",
  "B: Flight 16 note has no bracket and is whole (got " + out + ")");
check(!/[()\[\]]/.test(out) && !/…$/.test(out), "B: no brackets, not truncated");
check(F.cleanHeroNote("Ship 43 completed a static fire, per NSF.") === "Ship 43 completed a static fire.", "B: ', per NSF' attribution dropped");
check(F.cleanHeroNote("Booster 23 rolled out (NASASpaceflight, 4 Dec).") === "Booster 23 rolled out.", "B: (outlet, date) reference dropped");
check(F.cleanHeroNote("Hot staging test planned [1] according to Ars Technica.") === "Hot staging test planned.", "B: footnote + 'according to' dropped");
check(F.cleanHeroNote("Flight 16 could catch the ship (Elon Musk, 3 Dec).") === "Flight 16 could catch the ship (Elon Musk, 3 Dec).", "B: a big prediction credited to Elon Musk keeps its credit");
check(F.cleanHeroNote("Launch targeted for late December, per SpaceX.") === "Launch targeted for late December, per SpaceX.", "B: a SpaceX credit is kept");
const long = "Word ".repeat(30) + "Starlink group satellites deployed into orbit after the ship separates from the booster stage.";
const fit = F.cleanHeroNote(long);
check(fit.length <= F.HERO_NOTE_MAX + 1 && /…$/.test(fit), "B: an over-long note ends with an ellipsis within the cap (" + fit.length + ")");
check(long.startsWith(fit.slice(0, -1)) && long.charAt(fit.length - 1) === " ", "B: the cut is at a whole word, never mid-word");
check(!/\s(?:and|of|the|to|into)…$/.test(fit), "B: never ends on a dangling small word");
check(/\.next-note \{ -webkit-line-clamp: 5; \}/.test(app), "B: the note clamp is 5 lines (pre-fitted text never reaches it at 320)");
// C: CSS stacking (the last rule wins)
const before = [...app.matchAll(/\.next::before \{ z-index: (-?\d+)( !important)?; \}/g)].map((m) => m[1]);
check(before.length && before[before.length - 1] === "-1", "C: the final .next::before z-index is -1 (bottom layer); got " + before.join(","));
check(/\.next \{ isolation: isolate; \}/.test(app), "C: .next is its own stacking context, so z-index -1 stays above the card background");
check(/\.next \.cd-tbc, \.next \.cd[^{]*\{ background-color: #48332E; \}/.test(app), "C: the 'Date to be confirmed' pill is opaque");
console.log(`\n${n - fails}/${n} passed`);
process.exit(fails ? 1 : 0);
