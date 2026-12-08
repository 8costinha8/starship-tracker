#!/usr/bin/env node
/* 29 Nov 2026 amendment. Bernardo's exact words (quote and test against them):
   1) "The post link for ship 43 should only to the x post just like the photo does."
      General rule: when the card photo comes from an X post, the main button opens that
      same X post and is labelled "View on X". Do not point the main button at an article
      just because the headline text came from that article. The article can stay on an
      Earlier row if it sources a fact.
   2) Flight 17 Earlier updates are "just so clean I love them. Information should be
      structured like that clean and short" — Flight 16 cryo Earlier (Ship 43 vs Ship 44)
      is messier and must match that short style.
      General rule: Earlier rows and the matching P1 pill / P2 headline use the short
      Flight 17 pattern (vehicle name + short status). No long narrative or stacked
      caveats in those lines.
   Offline, frozen fixture (prod main 90ab59d) + recorded f16-review sources. Never reads
   live mutating data for exact counts. Writes nothing.
   node scripts/test-f16-headline-style.js */
"use strict";
const fs = require("fs"), path = require("path");
const RR = require("./review-rules.js");
const RoadRules = require("./road-rules.js");
globalThis.RoadRules = RoadRules;
try { globalThis.RoadMoveRoute = require("./move-route.js"); } catch (e) { /* optional */ }
const { appFns } = require("./app-fns-test-helper.js");
const ROOT = path.join(__dirname, "..");
const FIX = path.join(ROOT, "tests/fixtures/f16-headline-relevance/road-live-90ab59d.json");
const fix = JSON.parse(fs.readFileSync(FIX, "utf8"));
const sources = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/f16-review/f16-sources.json"), "utf8"));
const lox = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/f16-review/f16-lox-feed-item.json"), "utf8"));
const extra = lox.feed_item ? [lox.feed_item] : [lox];
const liveForApply = structuredClone(fix);
for (const f of liveForApply.feed_items || []) delete f.card_hide;
const applied = RR.applyToRoad(liveForApply, { sources, extraFeedItems: extra, log: () => {} });

let fails = 0, n = 0;
const check = (ok, m) => { n++; console.log((ok ? "ok   " : "FAIL ") + m); if (!ok) fails++; };

const S43_X = "https://x.com/FelixSchlang/status/2114533727514640403";
const S43_NSF = "https://www.nasaspaceflight.com/2026/10/roberts-road-expansion-flight-16/";
const S43_HEAD = "Ship 43 completed two cryo proof tests at Massey's.";
const S43_AT_MB = "Ship 43 is at Mega Bay 2.";
const S43_ROLL = "Ship 43 rolled out to Massey's.";
const B23_HEAD = "Booster 23's second visit to Massey's showed no visible testing."; // 6 Dec: no "(unconfirmed)" bracket

function cardsOf(road, flight) {
  const f = (typeof flight === "number") ? A.roadForFlight(road, flight) : road;
  return A.rtfCards(f).filter((c) => c && !c.empty && c.h);
}
function byId(cards, id) { return cards.find((c) => (c.h && c.h.id) === id || c.id === id); }
function headOf(c) { return String((c && c.h && (c.h.card_text || c.h.text)) || ""); }
function earlierOf(c) { return ((c && c.h && c.h.updates) || []).map((u) => String(u.card_text || u.text || "")); }
function sid(u) { return (String(u || "").match(/status\/(\d{15,})/) || [])[1] || null; }
function same(a, b) { return !!(a && b && (a === b || (sid(a) && sid(a) === sid(b)))); }

let A;
appFns(["rtfCards", "cardDate", "roadForFlight", "rtfRowText", "urlOf", "rtfIsX", "rtfViewUrl", "rtfLinkText", "vehiclesForFlight"], (fns) => {
  const cs = fns.rtfCards(fns.roadForFlight(applied.road, 16));
  for (const c of cs) if (c && c.h) fns.cardDate(c.h);
  A = fns; return true;
});
check(!!A && typeof A.rtfViewUrl === "function" && typeof A.rtfLinkText === "function",
  "loaded rtfCards / rtfViewUrl / rtfLinkText from app.js");

const cards = cardsOf(applied.road, 16);
const s43c = byId(cards, "rtf-cryo-S43");
const b23c = byId(cards, "rtf-cryo-B23");

// ---------- Change A: "The post link for ship 43 should only to the x post just like the photo does." ----------
{
  const h = s43c && s43c.h;
  const mo = h && h.media_override;
  const view = A.rtfViewUrl(h);
  const label = A.rtfLinkText(view);
  check(!!(mo && mo.image) && same(mo.post_url, S43_X),
    "S43 cryo photo is still the FelixSchlang X post " + S43_X + " (got " + (mo && mo.post_url) + ")");
  check(same(view, S43_X) && same(view, mo.post_url),
    "S43 cryo main button opens the same X post as the photo (got " + view + ")");
  check(label === "View on X", "S43 cryo main button is labelled \"View on X\" (got " + label + ")");
  check(!same(view, S43_NSF) && !/nasaspaceflight\.com/i.test(String(view || "")),
    "S43 cryo main button does not open the NSF article just because the headline text came from it (got " + view + ")");
}

{
  // General rule, not a one-off: photo from an X post → button is that post, even when h.url is an article.
  const h = {
    url: "https://www.nasaspaceflight.com/2026/10/example-article/",
    text: "Ship 99 completed two cryo proof tests at Massey's.",
    media_override: { image: "images/example.jpg", post_url: "https://x.com/FelixSchlang/status/9990000000000000001", author: "FelixSchlang", credit_only: false }
  };
  const view = A.rtfViewUrl(h);
  check(same(view, h.media_override.post_url) && A.rtfLinkText(view) === "View on X",
    "general: when the card photo comes from an X post, the main button is that X post, labelled View on X (got " + view + ")");
  check(!/nasaspaceflight\.com/i.test(String(view || "")),
    "general: the main button is not the article just because the headline text came from that article");
}

{
  // Default / stock raptor photo is not "the card photo from an X post".
  const h = {
    url: "https://www.nasaspaceflight.com/2026/10/example-article/",
    text: "Engine installation under way since 30 Oct.",
    media_override: { image: "images/booster-raptor-default.jpg", post_url: "https://x.com/Someone/status/9990000000000000002", author: "Someone", default_photo: true, credit_only: false }
  };
  const view = A.rtfViewUrl(h);
  check(view === h.url && A.rtfLinkText(view) === "View article",
    "general: a default raptor photo does not steal the main button; the headline source stays (got " + view + ")");
}

// ---------- Change B: short Flight 17 "Vehicle + status" style ----------
{
  const s43Pill = RoadRules.newestPillForCard(applied.pills, "rtf-cryo-S43", 16)
    || applied.pills.find((p) => p.vehicleId === "S43" && p.box === "cryo");
  check(s43Pill && s43Pill.text === S43_HEAD,
    "S43 cryo Page 1 pill is \"" + S43_HEAD + "\" (got " + (s43Pill && s43Pill.text) + ")");
  check(headOf(s43c) === S43_HEAD && headOf(s43c) === s43Pill.text,
    "S43 cryo Page 2 headline equals its short Page 1 pill (got " + headOf(s43c) + ")");
  check(!/then returned|on 23 Oct|overnight roll/.test(headOf(s43c)),
    "S43 cryo headline is not the long narrative (return stays in Earlier)");
  const earlier = earlierOf(s43c);
  check(earlier.length === 0, "S43 cryo has 0 Earlier rows: 6 Dec 19:28 (Bernardo: location-only moves never appear as card updates): its two rows (is at Mega Bay 2, rolled out to Massey's) are location moves, kept in the data (got " + earlier.length + ": " + earlier.join(" | ") + ")");
  check(!earlier.includes(S43_AT_MB) && !earlier.includes(S43_ROLL),
    "S43 cryo Earlier no longer lists \"" + S43_AT_MB + "\" or \"" + S43_ROLL + "\" (location moves are notify_only)");
  check(!earlier.includes(S43_HEAD), "S43 cryo Earlier does not duplicate the headline");
  check(A.cardDate(s43c.h) === "22–26 Oct", "S43 cryo date line stays 22–26 Oct (got " + A.cardDate(s43c.h) + ")");
  const at0 = (s43c.h.updates[0] && (s43c.h.updates[0].at || s43c.h.updates[0].date)) || "";
  const at1 = (s43c.h.updates[1] && (s43c.h.updates[1].at || s43c.h.updates[1].date)) || "";
  check(at0 === "" && at1 === "", "S43 cryo has no Earlier rows left, so no dates to keep (got " + at0 + " | " + at1 + ")");
}

{
  // 8 Dec (SPEC R5/D6, Bernardo-approved: "never a non-event lead"): the second-visit "showed no visible testing" line can no longer lead the B23 cryo card; the card leads with the
  // 15 Oct completion (one extended cryo proof test). The second-visit line stays in the data (pill, history), it is simply not the headline.
  const b23Pill = RoadRules.newestPillForCard(applied.pills, "rtf-cryo-B23", 16);
  check(b23Pill && /^Booster 23 completed one extended cryo proof test at Massey's\.$/.test(b23Pill.text) && !RoadRules.NONEVENT.test(b23Pill.text),
    "B23 cryo leading pill is the 15 Oct completion, never the non-event (got " + (b23Pill && b23Pill.text) + ")");
  check(applied.pills.some((p) => p.cardId === "rtf-cryo-B23" && p.text === B23_HEAD), "the second-visit pill is still kept in the data (history), just not the lead");
  check(headOf(b23c) === "Booster 23 completed one extended cryo proof test at Massey's.",
    "B23 cryo Page 2 headline is the completion (got " + headOf(b23c) + ")");
  check(!/\(unconfirmed\)/.test(headOf(b23c)) && !/no visible testing/i.test(headOf(b23c)), "B23 cryo headline has no bracket and is not a non-event");
  const earlier = earlierOf(b23c);
  check(earlier.length === 0, "B23 cryo is Complete with no Earlier rows (D6: the stand lift and the location moves are history only) (got " + earlier.length + ": " + earlier.join(" | ") + ")");
  const long = /then returned|after an overnight|NSF reports|most likely a pass|SpaceX has not stated a result|of about 12 hours|ahead of the trip|Left Massey's for Mega Bay 1\.|the purpose is unconfirmed/;
  check(earlier.every((t) => /^Booster 23 /.test(t) && !long.test(t)),
    "B23 cryo Earlier rows are short \"Booster 23 + status\" lines with no stacked caveats (got " + earlier.join(" | ") + ")");
  check(!earlier.includes(B23_HEAD), "B23 cryo Earlier does not duplicate the headline");
  check(A.cardDate(b23c.h) === "13–15 Oct", "B23 cryo date line is the completed round, 13–15 Oct (got " + A.cardDate(b23c.h) + ")"); // 8 Dec: was 28–30 Oct while the second visit led
}

{
  // shortStatusText is a general rewriter; already-short Flight 17 lines stay as they are.
  const keep = [
    "Ship 44 completed cryo testing.",
    "Ship 44 is at Mega Bay 2.",
    "Ship 44 left Massey's.",
    "Ship 44 began cryo testing at Massey's.",
    "Ship 44 is at Massey's.",
    "Ship 44 rolled out for its cryogenic proof campaign."
  ];
  for (const line of keep) {
    check(RoadRules.shortStatusText(line, "Ship 44") === line,
      "Flight 17 pattern is left alone: \"" + line + "\"");
  }
  check(RoadRules.shortStatusText("Completed two cryo proof tests at Massey's on 23 Oct, then returned to Mega Bay 2.", "Ship 43") === S43_HEAD,
    "long S43 pill shortens to \"" + S43_HEAD + "\"");
  check(RoadRules.shortStatusText("Back inside Mega Bay 2 after an overnight roll from Massey's.", "Ship 43") === S43_AT_MB,
    "long S43 return shortens to \"" + S43_AT_MB + "\"");
  check(RoadRules.shortStatusText("Rolled out to Massey's for Ship 43 cryo testing (round 1).", "Ship 43") === S43_ROLL,
    "long S43 rollout shortens to \"" + S43_ROLL + "\"");
  check(RoadRules.shortStatusText("Second visit to Massey's. No visible testing; the purpose is unconfirmed.", "Booster 23") === B23_HEAD,
    "long B23 pill shortens to the short unconfirmed line");
  check(RoadRules.shortStatusText("Left Massey's for Mega Bay 1. No visible testing during the 28–30 Oct visit; an ambient pressure test is unconfirmed.", "Booster 23") === "Booster 23 left Massey's.",
    "30 Oct leave stays a leave line (unconfirmed fact is not repeated on the beat)");
}

{
  // Photos / badges / rtf_pic unchanged vs the pre-amendment card built from the same frozen fixture's raw beats.
  const base = cardsOf(fix, 16);
  const bS43 = byId(base, "rtf-cryo-S43");
  check(bS43 && s43c.h.media_override.image === bS43.h.media_override.image,
    "S43 cryo photo URL is unchanged (got " + (s43c.h.media_override && s43c.h.media_override.image) + ")");
  const bB23 = byId(base, "rtf-cryo-B23");
  check(bB23 && b23c.h.media_override.image === bB23.h.media_override.image,
    "B23 cryo photo URL is unchanged (got " + (b23c.h.media_override && b23c.h.media_override.image) + ")");
}

if (fails) { console.error("\n" + fails + " failure(s) in " + n + " checks"); process.exit(1); }
console.log("\nAll " + n + " F16 headline-style checks passed on the frozen 90ab59d fixture.");
