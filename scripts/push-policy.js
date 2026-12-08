/* Push policy (one place, used by sendPush for every feed: Road, news, mission, flight-checker).
   - Dedupe: ONE push per vehicle + event type + UK day, across all feeds (keyed on what the push says).
   - Milestones always push (unless deduped). Everything else is a minor update: silent in-app,
     except after a quiet stretch — if NO push of any kind went out in the last QUIET_WINDOW_HOURS,
     the single most significant minor update pushes (then the window resets, so at most 1 per stretch). */
const TA = require("./test-article.js");
const MINOR_QUIET_MS = 6 * 3600e3; // PREVIEW p18 (Bernardo via Cypher, 30 Nov 17:58 UK): minor-update quiet window 6 h (was 24 h)
const QUIET_WINDOW_HOURS = MINOR_QUIET_MS / 3600e3;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ukDay = (iso) => { const t = Date.parse(iso); if (!Number.isFinite(t)) return "?"; const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "numeric", timeZone: "Europe/London" }).formatToParts(new Date(t)).map((x) => [x.type, x.value])); return `${Number(p.day)} ${MON[p.month - 1]}`; };

const HEDGE = /\b(ahead of|preparing|prepare|potential|could|may|might|expected|planned|soon|ready for|for (?:a |its |the )?(?:potential )?static|road closed?|closure|loading|begun|noted|activity|reportedly|possible)\b/i;
// Milestones: [type, regex, needs-no-hedge]
const MILESTONES = [
  ["flight_results", /\b(splash(?:ed)? ?down|landed|flight (?:\d+ )?(?:results?|success|was a success)|reached orbit|mission success)\b/i, true],
  ["catch", /\b(caught|catches (?:the )?(?:booster|ship)|catch (?:was )?successful|successful(?:ly)? catch)\b/i, true],
  ["launch", /\b(lift(?:s|ed)? ?off|launched|launches)\b/i, true],
  ["launch_date", /\b(NET \d+|targeting (?:NET )?\d|launch date (?:set|moved|slips?|changed|now)|now targeting|launch (?:is )?(?:set|scheduled) for)\b/i, false],
  ["faa_licence", /\b(FAA (?:licen[cs]e|license) (?:issued|granted|approved|modified|modification approved)|licen[cs]e (?:issued|granted|approved)|FAA (?:issues|grants|approves))\b/i, true],
  ["wdr", /\b(wdr|wet dress)\b.*\b(complet\w*|conduct\w*|perform\w*|done|underway|begins?)\b|\b(complet\w*|conduct\w*)\b.*\b(wdr|wet dress)\b/i, true],
  ["stacking", /\b(full stack|fully stacked|stacked (?:on|atop) (?:booster|b\d+)|(?:ship|s\d+) (?:\w+ )?stacked|stacks? (?:ship|s\d+))\b/i, true],
  ["raptors_installed", /\b(all (?:\d+ )?(?:raptors?|engines?) installed|engines? installed|raptors? installed|full set of (?:raptors?|engines?))\b/i, true], // 8 Dec (Bernardo yes, B23 audit fix 3): "installed" is required; "fires all 33 Raptors in a static fire" is a static fire, never Raptors installed
  // "completed its first round of cryogenic proof testing", "completed 2 cryogenic proof tests", "has completed its 1st cryo test"
  ["cryo_complete", /\b(complet\w* (?:its |a |the )?(?:first |second |third |final |further |\d+(?:st|nd|rd|th)? |two |three )?(?:round (?:of )?|set (?:of )?|campaign (?:of )?)?cryo|cryo\w* (?:proof )?(?:test\w* )?(?:campaign )?(?:complete\w*|done|finished))/i, true],
  ["static_fire", /\bstatic[- ]?fir\w*\b/i, "sf"],
  // 8 Dec (fix 8): a road closure / delay for a named vehicle is its own notify-only type (never "rollout": it would dedupe the real rollout push)
  ["road_closure", /\broad (?:closure|delay|closed)s?\b/i, false],
  ["rollout", /\b(rolls?|rolled|rolling|heads?|headed|heading|arrives?|arrived|moved|moves) (?:out )?(?:back )?to (?:the )?(?:launch site|pad|launch pad|orbital launch|olm|pad \d|pad-\d)\b|\brolls? out\b|\brolled out\b/i, false],
];
const SF_HEDGE = /\b(road closed?|closure|loading|begun|noted|activity|potential|could|may|might|expected|planned|ready for|ahead of (?:its |a |the )?(?:potential )?(?:full[- ]duration )?static|for (?:a |its |the )?(?:potential )?(?:full[- ]duration )?static)\b/i;
// static-fire-dedupe (LOCAL CANDIDATE, 6 Dec): "Full duration six-engine static fire with Starship 43" (SpaceX, 6 Dec 17:15 UK) names a
// firing that happened, with no verb; "full duration" before "static fire" now counts as done (hedged forms stay out via SF_HEDGE).
const SF_DONE = /\b(conduct\w*|complet\w*|perform\w*|fired|fires|lit up|lights up|ignit\w*|done|test fires?)\b|\bfull[- ]duration\b(?=[^.]*\bstatic[- ]?fir)/i;
/* Static-fire VARIANTS (static-fire-dedupe, LOCAL CANDIDATE, 6 Dec): one alert per FIRING, not one per vehicle + UK day.
   5 Dec: S43's single-engine alert (00:15) silenced the six-engine firing 16 h later as "duplicate S43|static_fire|5 Dec".
   - single  : single- / one-engine / one Raptor
   - multi   : two / three / six-engine, all six Raptors, multi-engine (a ship's full set)
   - booster : any Booster (B##) static fire, 33-engine / all 33 / spin prime (its own vehicle anyway; named so the key says it)
   - "full duration" is a QUALIFIER, not a variant: on its own it inherits the engine count of the latest firing of that vehicle on
     that event day ("full duration static fire" at 18:33 = the six-engine firing at 16:15); with an engine count it is that count.
   - generic ("completed a static fire", "both static fires") inherits the same way; with nothing to inherit it is "any".
   Policy key for a static fire: vehicle|static_fire|EVENT day|variant(s) (4th segment; v|t|d parsers keep working).
   EVENT day = n.event_at (feed items carry it), else "yesterday"/"last night" → the day before, else the post's UK day.
   A later-day recap of a firing that already ALERTED (SpaceX's next-day post) is push-gate staleCheck's job: it now compares the
   variant, so the recap of the same firing is stale and a DIFFERENT firing on a later day is not. */
const SF_SINGLE = /\b(?:single|one|1)(?:[- ]engine\b|-(?=\s+and\b))|\b(?:a single|one|1) raptor\b|\bsingle[- ]raptor\b/i;
const SF_MULTI = /\b(?:two|three|six|2|3|6|multi)[- ]engines?\b|\b(?:all )?(?:two|three|six|2|3|6) raptors\b|\ball (?:six|6|three|3) (?:engines|raptors)\b/i;
const SF_BOOSTER = /\b(?:33|thirty[- ]three)[- ]engines?\b|\ball 33\b|\b33 raptors\b/i; // spin prime is its own event type (spin_prime), never a static-fire variant
/* Follow-up (Scripto rulings, 6 Dec 18:03 UK), LOCAL CANDIDATE:
   R1 firing language without the words "static fire" ("fired all six Raptors", "fired 1 Raptor", "six-engine firing", "lit its engines")
      is a static fire, never "other" — unless the text is about a launch / flight / landing / in-flight burn (SF_FLIGHT_CTX) or hedged.
   R2 a past-tense mention ("Yesterday's six-engine static fire of Ship 43 … was another step toward Flight 16") is a known firing,
      so it dedupes / goes stale against that firing instead of slipping out as a minor update.
   R3 the vehicle is the SUBJECT of the firing verb ("After Ship 42's static fires…, Ship 43 completed…" → S43).
   R4 spin prime is its own milestone type: vehicle|spin_prime|EVENT day, alerts once, never static_fire, never "other".
   R5 full duration with no engine count = a multi-engine firing (ships): it never folds into single. */
const SF_FIRE_LANG = /\b(?:fired|fires|lit|ignited|test[- ]fired|hot[- ]?fired)\s+(?:up\s+)?(?:all\s+)?(?:(?:its|her|the|both)\s+)?(?:\d{1,2}\s+|one\s+|a single\s+|single\s+|two\s+|three\s+|six\s+|thirty[- ]three\s+)?(?:sea[- ]level\s+|vacuum\s+)?(?:raptors?|engines?|rvacs?)\b|\b(?:single|one|1|two|three|six|2|3|6|33|multi)[- ]engine (?:firing|test[- ]fire|hot[- ]?fire)\b|\bhot[- ]?fire(?:d)?\b|\b(?:all\s+)?(?:\d{1,2}\s+|one\s+|two\s+|three\s+|six\s+|thirty[- ]three\s+)?(?:sea[- ]level\s+|vacuum\s+)?(?:raptors?|engines?|rvacs?)\s+(?:were\s+|was\s+)?(?:fired|lit|ignited|test[- ]fired)\b/i; // last alternative: verb-second "All six Raptors fired on Ship 42" (Tusk 5h)
const SF_FLIGHT_CTX = /\b(?:launch\w*|lift(?:s|ed)?[- ]?off|liftoff|in[- ]flight|during (?:the |its )?flight|in space|orbit\w*|re-?entry|deorbit|boost-?back|landing|landed|lands|splash\w*|catch\w*|caught|ascent|flip|relight|relit|burn\w*)\b/i;
const SF_FIRE_HEDGE = /\b(?:will|plans?|planned|set to|scheduled|expected|could|may|might|potential\w*|preparing|ready to|aims? to|going to|attempt\w*|scrub\w*|abort\w*|stood down|stand down|tomorrow)\b|\bahead of (?:its |a |the )?(?:potential )?(?:static|fir|test)/i;
// R2: "Yesterday's / today's / last night's … static fire" or "the static fire was a success" = it happened
const SF_PAST = /\b(?:yesterday's|today's|tonight's|last night's|this (?:morning|afternoon|evening)'s|(?:mon|tues|wednes|thurs|fri|satur|sun)day's)\b(?=[^.]*\bstatic[- ]?fir)|\bstatic[- ]?fire (?:was|is) (?:a success|successful|done)\b/i;
const SF_PAST_HEDGE = /\b(?:scrub\w*|abort\w*|attempt\w*|delay\w*|stood down|stand(?:s|ing)? down|called off|postponed|upcoming|planned|tomorrow)\b/i;
const SP_RE = /\bspin[- ]?prim(?:e|ed|ing)\b/i;
const SP_HEDGE = /\b(?:ahead of|for|before|potential|planned|expected|could|may|might|preparing|ready for|road closed?|closure)\s+(?:a |an |its |the )?(?:potential |possible )?spin[- ]?prime|\bspin[- ]?prime (?:is |was )?(?:planned|expected|scheduled|possible|tomorrow|tonight)\b|\b(?:after|following|since)\s+(?:its |the |a |yesterday's )?spin[- ]?prime\b/i;
const isSpinPrime = (t) => SP_RE.test(t) && (SF_DONE.test(t) || /\bspin[- ]?primed\b/i.test(t)) && !SP_HEDGE.test(t);
// Scripto 18:38 UK: a past-tense firing verb (lit / fired / ignited) with an engine count or "Raptors"
// names a completed firing. "for a static fire" after it is a purpose phrase, not a hedge; hedging
// applies only when there is no such verb ("preparing for a static fire", "will fire tomorrow" stay minor).
// Scripto 18:44 UK: that override applies ONLY to the purpose phrase; it never waives DOUBT markers.
// Scripto 18:48 UK: reports / report that / reportedly are source attribution, not doubt, on their own
// (they count as doubt only together with a marker below). Standalone doubt: unconfirmed, not confirmed,
// unverified, may have, might have, appears to have, possibly, rumou?r. Any such marker means it is not
// a firing (existing minor key).
const hasCompletedFiringVerb = (t) => SF_FIRE_LANG.test(t) && /\b(?:fired|lit|ignited|test[- ]fired|hot[- ]?fired)\b/i.test(t);
const SF_DOUBT = /\b(?:not confirmed|unconfirmed|unverified|may have|might have|appears to have|possibly|rumou?rs?)\b/i;
const SF_PURPOSE = /\bfor (?:a |its |the )?(?:full[- ]duration )?static(?:[- ]?fir\w*)?/i; // unhedged purpose only; "for a potential static fire" stays a hedge
const hedgeBlocks = (t) => SF_DOUBT.test(t) || SF_FIRE_HEDGE.test(t) || SF_HEDGE.test(hasCompletedFiringVerb(t) ? String(t).replace(SF_PURPOSE, " ") : t);
const isFiringLang = (t) => SF_FIRE_LANG.test(t) && !SF_FLIGHT_CTX.test(t) && !hedgeBlocks(t);
// 8 Dec (Bernardo yes, B23 audit fix 3): an official caption that is only "Static fire of <vehicle>" or "<vehicle> static fire" (SpaceX's own
// style, no verb) names a firing that happened. Only the bare headline counts (optionally with the engine count and a place); any hedge,
// plan, scrub, doubt or extra noun ("static fire stand", "static fire tomorrow", "static fire prep") keeps the old minor handling.
const SF_VEH_PHRASE = "(?:the\\s+)?(?:(?:super heavy\\s+)?(?:booster|ship)\\s*\\d{1,3}|starship\\s+\\d{1,3}|super heavy(?:\\s+booster)?|booster|ship|[BS]\\d{1,3})";
const SF_ENG = "(?:(?:full[- ]duration|single[- ]engine|\\d{1,2}[- ]engine|(?:one|two|three|six|thirty[- ]three)[- ]engine)\\s+)?";
const SF_PLACE = "(?:\\s+(?:at|on|in)\\s+(?:the\\s+)?[A-Za-z0-9'][A-Za-z0-9' ]{0,30})?";
const SF_HEADLINE_A = new RegExp("^" + SF_ENG + "static[- ]?fire\\s+(?:of|with|for)\\s+" + SF_VEH_PHRASE + SF_PLACE + "$", "i");
const SF_HEADLINE_B = new RegExp("^" + SF_VEH_PHRASE + "\\s+" + SF_ENG + "static[- ]?fire" + SF_PLACE + "$", "i");
const isStaticFireHeadline = (t) => { const h = String(t || "").replace(/https?:\/\/\S+/g, " ").replace(/#\w+|@\w+/g, " ").replace(/\s+/g, " ").trim().replace(/[.!\s]+$/, ""); return (SF_HEADLINE_A.test(h) || SF_HEADLINE_B.test(h)) && !hedgeBlocks(h) && !SF_FUTURE.test(h) && !SF_DOUBT.test(h) && !SF_SCRUB.test(h) && !SF_FLIGHT_CTX.test(h) && !/\b(?:stand|tower|prep|preparations?|campaign|window|slot|activity|attempt|test article)\b/i.test(h); };
const isPastFiring = (t) => /\bstatic[- ]?fir/i.test(t) && SF_PAST.test(t) && !SF_PAST_HEDGE.test(t) && !SF_HEDGE.test(t) && !SF_DOUBT.test(t);
/* Follow-up 3 (Scripto rulings, 6 Dec 18:16 UK), LOCAL CANDIDATE:
   G3 one post naming a spin prime for one vehicle and a static fire for ANOTHER ("Booster 19 completed a spin prime and Ship 44
      completed a six-engine static fire") is keyed on the static fire of its own vehicle (S44|static_fire|…); the spin prime of the
      other vehicle is reported in cls.also (not pushed, not logged as a key: the push path sends one push per post, so it never
      consumes or is silenced by a standalone B19 spin prime). Same vehicle / no clear subjects → spin prime, as R4.
   Scrubs / stand-downs / planned / NET / called off / hedged static-fire wording is non-firing static-fire news: never a firing key,
      never flight|launch_date, and keeps the EXISTING minor key and rules unchanged (vehicle|other|day via minorType; Scripto 18:19 UK — no new key). */
const SF_SCRUB = /\b(?:scrub\w*|abort\w*|stood down|stand(?:s|ing)? down|called off|call(?:s|ing)? off|postpon\w*|delay\w*|attempt\w*)\b/i;
const SF_VERB_BEFORE = /\b(?:complet\w*|conduct\w*|perform\w*|carried out|fired)\b[^.;]{0,60}\bstatic[- ]?fir/i; // "completed a static fire after an earlier scrub" is still a firing
const SF_LAUNCH_WORDS = /\b(?:launch(?:es|ed|ing)?\b(?! (?:site|pad|mount|tower))|lift ?off|liftoff|flight \d+)/i; // a real launch-date post that also mentions a static fire keeps its launch_date
// Tusk HOLD 18:21 UK: "Ship 43 will conduct a six-engine static fire tomorrow" is a plan, not a firing (SF_DONE matched "conduct")
const SF_FUTURE = /\b(?:will|set to|scheduled to|plans? to|planning to|aims? to|going to|expected to|ready to|preparing to|about to)\s+(?:\w+\s+)?(?:conduct|perform|attempt|carry out|do|fire|undergo|complete|test[- ]fire|hot[- ]fire|light)\b/i;
const isSfScrub = (t) => /\bstatic[- ]?fir/i.test(t) && SF_SCRUB.test(t) && !SF_VERB_BEFORE.test(t);
// G3: per-clause events — each firing / spin-prime verb with its subject (last vehicle before it in the sentence); the clause after the
// verb stops at the next vehicle mention, so "B19 completed a spin prime and Ship 44 completed … static fire" gives two clauses.
function clauseEvents(text, vehicles = []) {
  const t = String(text || "");
  const VERB = /\b(?:conduct\w*|complet\w*|perform\w*|fired|lit|ignited|test[- ]fired|hot[- ]?fired|carried out)\b/gi;
  const SF_NOUN = /\b(?:static[- ]?fir\w*|raptors?|engines?|rvacs?|hot[- ]?fire)\b/i;
  const VEH = /\b(?:(?:Booster|B)\s*(\d{2,3})|(?:Ship|S)\s*(\d{2,3})|Starship\s+(\d{2,3}))(?!\.\d)\b/gi;
  const tracked = (vehicles || []).map(String);
  const mentions = [...t.matchAll(VEH)].map((m) => ({ i: m.index, end: m.index + m[0].length, v: m[1] ? `B${m[1]}` : m[2] ? `S${m[2]}` : tracked.includes(`S${m[3]}`) ? `S${m[3]}` : null })).filter((x) => x.v);
  const out = [];
  for (const m of t.matchAll(VERB)) {
    const next = mentions.find((x) => x.i > m.index);
    let after = t.slice(m.index, Math.min(m.index + 80, next ? next.i : Infinity)).split(/[.;]/)[0];
    const type = SP_RE.test(after) ? "spin_prime" : SF_NOUN.test(after) ? "static_fire" : null;
    if (!type) continue;
    const sentStart = Math.max(t.lastIndexOf(".", m.index - 1), t.lastIndexOf(";", m.index - 1)) + 1;
    if (SF_FUTURE.test(t.slice(Math.max(sentStart, m.index - 30), m.index + m[0].length))) continue; // "Ship 44 will conduct …" is not a firing clause
    const before = mentions.filter((x) => x.end <= m.index && x.i >= sentStart);
    out.push({ type, vehicle: before.length ? before[before.length - 1].v : null });
  }
  return out;
}
// G3: { sf, sp } when one post fires one vehicle and spin-primes ANOTHER, else null
function splitSpinAndFire(t, vehicles = []) {
  if (!/\bstatic[- ]?fir|\b(?:raptors?|engines?)\b/i.test(t)) return null;
  const ev = clauseEvents(t, vehicles);
  const sp = ev.find((e) => e.type === "spin_prime" && e.vehicle), sf = ev.find((e) => e.type === "static_fire" && e.vehicle);
  return sp && sf && sp.vehicle !== sf.vehicle ? { sf: sf.vehicle, sp: sp.vehicle } : null;
}
// R3: the vehicle that fired = the last vehicle named before the firing verb, in the same sentence; null if none (caller keeps vehicleOf)
function firingSubject(text, vehicles = []) {
  const t = String(text || "");
  const VERB = /\b(?:conduct\w*|complet\w*|perform\w*|fired|lit|ignited|test[- ]fired|hot[- ]?fired|carried out)\b/gi;
  const NOUN = /\b(?:static[- ]?fir\w*|spin[- ]?prim\w*|raptors?|engines?|rvacs?|hot[- ]?fire)\b/i;
  const VEH = /\b(?:(?:Booster|B)\s*(\d{2,3})|(?:Ship|S)\s*(\d{2,3})|Starship\s+(\d{2,3}))(?!\.\d)\b/gi;
  const tracked = (vehicles || []).map(String);
  const mentions = [...t.matchAll(VEH)].map((m) => ({ i: m.index, end: m.index + m[0].length, v: m[1] ? `B${m[1]}` : m[2] ? `S${m[2]}` : tracked.includes(`S${m[3]}`) ? `S${m[3]}` : null })).filter((x) => x.v);
  for (const m of t.matchAll(VERB)) {
    const after = t.slice(m.index, m.index + 80).split(/[.;]/)[0];
    if (!NOUN.test(after)) continue; // not the firing verb
    const sentStart = Math.max(t.lastIndexOf(".", m.index - 1), t.lastIndexOf(";", m.index - 1)) + 1;
    const before = mentions.filter((x) => x.end <= m.index && x.i >= sentStart);
    if (before.length) return before[before.length - 1].v;
  }
  return null;
}
const SF_FULL = /\bfull[- ]duration\b/i;
const SF_YESTERDAY = /\b(?:yesterday|last night)\b/i;
// = push-guards.js G2 "source post is > 6 h old" (push-guards.js:71). Same value, used ONLY to stop the new per-variant split from
// creating a late (backfill) alert for a firing on a day that already alerted. Not a new timing; no existing value changed.
const SF_LATE_MS = 6 * 3600e3;
function sfVariants(text, vehicle) {
  const t = String(text || "");
  if (/^B\d/i.test(String(vehicle || "")) || SF_BOOSTER.test(t)) return ["booster"];
  const v = [];
  if (SF_SINGLE.test(t)) v.push("single");
  if (SF_MULTI.test(t)) v.push("multi");
  return v;
}
const MINOR_RANK = { cryo_progress: 6, transport: 5, lift: 4, pad_work: 3, other: 1 };
function minorType(t) {
  if (/cryo/i.test(t)) return "cryo_progress";
  if (/\b(transport\w*|heads?|rolls?|moved?|moving|returns?|arrives?|departs?|transporter|stand)\b/i.test(t)) return "transport";
  if (/\b(lift\w*|lifted|lifting|catch height)\b/i.test(t)) return "lift";
  if (/\b(pad|trench|tower|mount|olm|bqd|deluge)\b/i.test(t)) return "pad_work";
  return "other";
}
// Batch 1 (22 Nov audit): a bare "Super Heavy" / "booster" / "ship" is the CURRENT flight's vehicle only when the text does not point elsewhere.
// ctx = { flight, live }: flight = the tracked flight (road.flight), live = it has lifted off. Without ctx the old behaviour is kept.
// Pointing elsewhere = names another flight, recap wording ("last week", "their first Starship"), or (before liftoff) a past-tense outcome:
// "Super Heavy performed a safe abort and splashed down" three days after Flight 15 is Flight 15's booster, not B23 (Flight 16).
const FLIGHT_NUMS = (t) => [...String(t || "").matchAll(/\b(?:flight\s*(\d{1,3})|(\d{1,3})(?:st|nd|rd|th)\s+(?:starship\s+)?flight)\b/gi)].map((m) => +(m[1] || m[2]));
const RECAP_LEX = /\b(last week|earlier this week|(?:a|one) week ago|a few days ago|(?:their|its|the) first (?:ever )?starship|first (?:ever )?(?:tower |chopstick )?catch|recap|re-?play|highlights?|relive|looking back|throwback|in review)\b/i;
const PAST_OUTCOME = /\b(splashed ?down|caught|was caught|landed|performed (?:a )?(?:safe )?(?:abort|landing|burn)|safe abort|ended its mission|reentered|re-entered|returned to (?:the )?launch site)\b/i;
const FUTURE = /\b(will|plans?|planned|aims? to|going to|could|may|might|expected|ahead of|next)\b/i;
function pointsElsewhere(text, ctx = {}) {
  if (!Number.isInteger(ctx.flight)) return false;
  const nums = FLIGHT_NUMS(text);
  if (nums.length && !nums.includes(ctx.flight)) return true;
  if (RECAP_LEX.test(text)) return true;
  return !ctx.live && PAST_OUTCOME.test(text) && !FUTURE.test(text);
}
function vehicleOf(text, vehicles = [], ctx0) {
  const ctx = ctx0 || {}; // no ctx at all = an existing caller that never passed flight context: the old behaviour, unchanged (test-audit-regression)
  const flight = TA.flightVehiclesIn(text);
  if (flight.length) return flight[0]; // an undotted flight vehicle wins over a test tank in the same text
  const ta = TA.firstTestArticle(text);
  if (ta) return ta.key; // S43.1 / Ship 43.1 / B18.1 — never the flight vehicle S43 / B18
  const m = String(text).match(/\b(?:(?:Booster|B)\s*(\d{2,3})|(?:Ship|S)\s*(\d{2,3}))(?!\.\d)\b/i);
  if (m) return m[1] ? `B${m[1]}` : `S${m[2]}`;
  // "Starship 43" (SpaceX's own name for Ship 43, 6 Dec 17:15 UK) → S43, only when S43 is a tracked vehicle (never "Starship 16" = a flight)
  const sm = String(text).match(/\bStarship\s+(\d{2,3})(?!\.\d)\b/i);
  if (sm && (vehicles || []).map(String).includes(`S${sm[1]}`)) return `S${sm[1]}`;
  const cur = pointsElsewhere(text, ctx) ? [] : (vehicles || []).map(String);
  const f0 = String(text).match(/\bflight (\d+)\b/i);
  // 8 Dec (Bernardo yes + amendment, B23 audit fix 4): a bare "Super Heavy booster" / "the ship" is no longer guessed as the current flight's
  // vehicle. who-is-it.js works out which vehicle it is (quoted post, alt text, the vehicle's known state and location, the flight, same-day
  // posts); only a post that cannot be resolved stays unmapped ("booster" / "ship") and goes to needs-review.
  const bare = (k, word) => { if (ctx.legacyBare || !ctx0) return cur.find((v) => v[0] === k) || (f0 ? `F${f0[1]}-${word}` : word); /* launch-day loss checks only ask whether the post is about a current vehicle */ let r = null; try { r = require("./who-is-it.js").resolveBare({ text, quoted_text: ctx.quoted_text, alt_text: ctx.alt_text, at: ctx.at }, { road: { vehicles: cur, flight: ctx.flight, hardware_flights: ctx.hardware_flights }, fleet: ctx.fleet, seenPosts: ctx.seenPosts, live: !!(ctx.liftoffAt || ctx.live) && cur.length > 0 }); } catch {} return r && r.vehicle && r.vehicle[0] === k ? r.vehicle : (f0 ? `F${f0[1]}-${word}` : word); };
  if (/\bbooster\b|super heavy/i.test(text)) return bare("B", "booster");
  if (/\bship\b/i.test(text)) return bare("S", "ship");
  const f = f0; if (f) return `F${f[1]}`;
  return "starship";
}
// Launch-day milestones, read on title + body (11 Nov rehearsal D1/D2/D3/D5: flight-checker pushes carry the event in the TITLE,
// e.g. "🚧 Launch delayed" / "Now 14 Nov 22:45"). Generic for any flight. The older rules above stay body-only: category titles
// such as "💥 Static fires: In progress" must not turn routine card pushes into milestones.
const MONS = "Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec";
const SOFT_HEDGE = /\b(could|may|might|potential(?:ly)?|possible|possibly|reportedly|rumou?r\w*)\b/i;
const DATE_CHANGE = new RegExp(`\\b(launch (?:delayed|postponed|scrubbed|slips?|slipped|moved)|launch (?:time|date|window) (?:is )?confirmed|confirmed the (?:flight \\d+ )?launch (?:date|time|window)|scrub(?:bed|s)?|stand(?:s|ing)? down|stood down|slip(?:s|ped)? to|T-0 (?:is|now|set|moved)|launch window (?:opens|is set|set)|set the (?:flight \\d+ )?launch window|new (?:launch (?:date|time)|estimated (?:date|time)|T-0|NET))\\b`, "i");
// "moved to <date>": a date change (not transport) when the launch / flight is the subject
const MOVED_TO_DATE = new RegExp(`\\b(?:moved|moves|pushed|delayed|postponed|slipped|slips|shifted)\\b[^.]{0,30}?\\bto (?:NET )?\\d{1,2} (?:${MONS})`, "i");
const LAUNCH_SUBJECT = /\b(launch|flight \d+|T-0|NET)\b/i, NOT_LAUNCH_SUBJECT = /\b(static[- ]?fire|wdr|wet dress|cryo|roll ?out|rolled out|stack\w*)\b/i;
const LIFTOFF = /\b(lift ?off!|liftoff of|lifted off|lifts off|is in the air|has launched)/i, COUNTDOWN = /\b(?:lift ?off|launch) in \d+\s*(?:min|h)/i;
const RESULT = /🏁|\bflight \d+\s*[—–-]\s*(?:success|partial|failure)\b|\bflight \d+ (?:was a (?:success|failure|partial success)|ended in (?:success|failure))\b/i;
const LOSS = /\b(?:booster|ship|super heavy|B\d{2,3}|S\d{2,3})\b[^.]{0,40}?\b(?:was lost|lost|exploded|broke up|was destroyed|did not survive|didn't survive|RUD|rapid unscheduled disassembly)\b|\bloss of (?:the )?(?:booster|ship|vehicle|super heavy)\b|\b(?:catch|landing|reentry|splashdown) (?:attempt )?failed\b|\bfailed (?:the |its )?(?:catch|landing|reentry)\b/i;
const ROLLOVER = /^\W*Road to Flight \d+\s*$/i;
// Item 8: the checker's overall result push title (check-flights.js logPush): "🏁 Flight 16 — Success"
const FINAL_RESULT_TITLE = /^\s*🏁\s*Flight (\d+)\s*[—–-]\s*(Success|Partial|Failure)\b/i;
// "Flight 15 is now 14 Nov" / "Flight 15 now 14 Nov 22:45": a date change only when the flight / launch itself is the subject
const NOW_DATE = new RegExp(`\\b(?:flight \\d+|launch(?: date| time| window)?|T-0|liftoff)\\s+(?:is\\s+)?now\\s+(?:(?:NET|on|at|for|targeting|set for)\\s+)?(?:\\d{1,2} (?:${MONS})|(?:[01]?\\d|2[0-3]):[0-5]\\d)\\b`, "i");
// the pre-launch livestream reminder ("📡 Livestream ready" / "Liftoff in 60 min"): its own event type, so it never dedupes a real liftoff push
const LIVESTREAM_TITLE = /\b(?:livestream|webcast)\b/i;
// a loss is a milestone only for the current flight's vehicles, between liftoff and liftoff + LOSS_WINDOW_HOURS
const LOSS_WINDOW_HOURS = 3;
const HOLD_TITLE = /^\W*Launch on hold\b/i; // PREVIEW p16 hold announcement (check-flights.js "⚠️ Launch on hold")
function launchDayType(title, body, { vehicles = [], liftoffAt = null, at = null } = {}) {
  const t = `${title} ${body}`;
  if (LOSS.test(t) && !HEDGE.test(body) && lossQualifies(t, { vehicles, liftoffAt, at })) return "vehicle_lost";
  if (RESULT.test(t)) return "flight_results";
  if (!SOFT_HEDGE.test(t) && (DATE_CHANGE.test(t) || NOW_DATE.test(t) || (MOVED_TO_DATE.test(t) && LAUNCH_SUBJECT.test(t) && !NOT_LAUNCH_SUBJECT.test(t)))) return "launch_date";
  if (LIFTOFF.test(t) && !COUNTDOWN.test(t) && !HEDGE.test(body)) return "launch";
  if (HOLD_TITLE.test(title)) return "launch_hold"; // PREVIEW p16: the checker's hold push is a milestone (skips the quiet window, like a date slip)
  if (ROLLOVER.test(title)) return "rollover";
  return null;
}
// the loss must name a current-flight vehicle (explicit "Ship 42" / "B22", or plain "the booster" / "the ship" resolved to the
// current one) and every explicitly numbered vehicle in it must be current; and it must fall inside liftoff .. liftoff + 3h
function lossQualifies(t, { vehicles = [], liftoffAt = null, at = null } = {}) {
  const cur = new Set((vehicles || []).map((v) => String(v).toUpperCase()));
  if (!cur.size) return false;
  const named = TA.flightVehiclesIn(t); // dotted test articles are not flight vehicles
  if (named.some((v) => !cur.has(v))) return false;
  if (!cur.has(vehicleOf(t, vehicles, { legacyBare: true }).toUpperCase())) return false;
  // W1: liftoffAt may be one ISO time or a list (recorded liftoff + liftoff push); the loss counts inside ANY anchor's window
  const when = Date.parse(at);
  if (!Number.isFinite(when)) return false;
  return (Array.isArray(liftoffAt) ? liftoffAt : [liftoffAt]).map((x) => Date.parse(x)).filter(Number.isFinite)
    .some((lo) => when >= lo && when <= lo + LOSS_WINDOW_HOURS * 3600000);
}
// liftoff time from the history: the latest real liftoff push / card ("🚀 Liftoff!", "… lifted off …"), whatever its verdict (a deduped
// generic liftoff row is still evidence), not a retracted row, not a countdown / livestream reminder
function liftoffFrom(history, now = Infinity) {
  let best = null;
  for (const r of history || []) {
    if (!r || r.retracted) continue;
    const tt = `${r.title || ""} ${r.body || ""}`;
    if (!LIFTOFF.test(tt) || COUNTDOWN.test(tt) || HEDGE.test(r.body || "") || /unconfirmed/i.test(r.title || "")) continue;
    const ts = Date.parse(r.sent_at || r.at);
    if (Number.isFinite(ts) && ts <= now && (best === null || ts > best)) best = ts;
  }
  return best === null ? null : new Date(best).toISOString();
}
// W1 (flight-day wet dress, 30 Nov): the RECORDED liftoff time of the tracked flight, from road.json mission_alerts, read the
// same way mission-alert.js resolveLiftoff() reads it (overrides.liftoff_actual first, then liftoff_actual). That value already
// follows the 2b1f93a one-way rule: syncFromChecker writes the Launch Library In Flight time when there is no manual T-0, and
// replaces a manual T-0 only when Launch Library In Flight is more than 2 min LATER (a lagging NET never replaces a later
// manual T-0). Only a time that has passed counts (a pre-filled future T-0 is a plan, not a liftoff), and only for the flight
// road.json is tracking (another flight's record never anchors this one's losses).
function recordedLiftoff(road, now = Date.now()) {
  const a = road && road.mission_alerts;
  if (!a) return null;
  if (Number.isInteger(a.flight) && Number.isInteger(road.flight) && a.flight !== road.flight) return null;
  const ov = a.overrides || {};
  const t = Date.parse(ov.liftoff_actual || a.liftoff_actual || "");
  if (!Number.isFinite(t) || t > now) return null;
  return new Date(t).toISOString();
}
// W3: which stage a confirmed result line is about ("Booster 23 was lost …", "Ship 43 splashed down …", "the booster was caught").
// Returns { vehicle, stage: "booster" | "ship" } or null. Hedged / planned wording is never a result, and the vehicle must be one of
// the current flight's (an explicit other vehicle is not this flight's result).
const STAGE_RESULT = /\b(caught|was caught|catch (?:was )?successful|splash(?:ed)? ?down|splashed|landed|soft landing)\b/i;
function stageOutcome(text, vehicles = []) {
  const t = String(text || "");
  if (!t || HEDGE.test(t) || FUTURE.test(t)) return null;
  if (!LOSS.test(t) && !STAGE_RESULT.test(t)) return null;
  const v = vehicleOf(t, vehicles, { legacyBare: true }), cur = new Set((vehicles || []).map((x) => String(x).toUpperCase()));
  if (!cur.has(String(v).toUpperCase())) return null;
  return { vehicle: v, stage: /^B/i.test(v) ? "booster" : "ship" };
}
// The launch date / time a launch_date push names ("14 Nov 22:45", "12 Nov"); attribution "(SpaceX, 14 Nov)" ignored.
function launchTarget(text) {
  const t = String(text).replace(/\([^()]*\)/g, " ");
  const d = t.match(new RegExp(`\\b(\\d{1,2}) (${MONS})[a-z]*\\b`, "i")), h = t.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (!d) return null;
  return `${Number(d[1])} ${d[2][0].toUpperCase()}${d[2].slice(1, 3).toLowerCase()}${h ? ` ${h[1].padStart(2, "0")}:${h[2]}` : ""}`;
}
const isConfirmed = (t) => !/\b(unconfirmed|unofficial)\b/i.test(t) && /\b(confirm\w*|official)\b|\bset the (?:flight \d+ )?launch window\b|\blaunch window opens\b/i.test(t);
// n: { title, body, at }. Returns { vehicle, type, milestone, rank, date, key } (+ target / confirmed for launch_date)
// liftoffAt (optional): ISO time of this flight's liftoff (decide() reads it from the history); a loss outside liftoff .. +3h is not vehicle_lost
function classify(n, ctx0 = {}) {
  const { vehicles = [], liftoffAt = null, now = null } = ctx0;
  const t = `${n.body || ""}`; const title = n.title || "";
  const unconfirmed = /unconfirmed/i.test(title) || n.unconfirmed;
  let type = null, split = null, sfNews = false;
  if (!unconfirmed) {
    const when = n.at || n.sent_at || (Number.isFinite(now) ? new Date(now).toISOString() : null);
    const ld = launchDayType(title, t, { vehicles, liftoffAt, at: when });
    // Item 8: the checker's "🏁 Flight N — Success / Partial / Failure" is its own event, one per flight. Its body repeats a
    // result sentence ("Booster 23 was caught by the tower.") that a mission line usually pushed already; keyed on that
    // sentence it was always a duplicate, so users never got the overall result. Keyed on the flight it is never confused
    // with a stage push (and a stage push is never deduped by it).
    const fr = FINAL_RESULT_TITLE.exec(title);
    if (fr) { const date = ukDay(n.at || n.sent_at); return { vehicle: `F${fr[1]}`, type: "flight_result", milestone: true, rank: 100, date, key: `F${fr[1]}|flight_result|${date}`, flight: Number(fr[1]), outcome: fr[2] }; }
    if (ld === "vehicle_lost") type = ld; // before "launch" / "catch": "Ship 42 was lost after liftoff"
    if (!type && LIVESTREAM_TITLE.test(title) && COUNTDOWN.test(`${title} ${t}`)) type = "livestream"; // milestone, as before, but its own key
    if (!type && isSpinPrime(t)) { split = splitSpinAndFire(t, vehicles); type = split ? "static_fire" : "spin_prime"; } // R4 (G3: other vehicle's static fire wins)
    if (!type && isFiringLang(t)) type = "static_fire"; // R1 (18:38: also when the text already names "static fire"; a purpose "for a static fire" after a completed firing verb is not a hedge)
    if (!type && isPastFiring(t)) type = "static_fire"; // R2
    if (!type && isStaticFireHeadline(t)) type = "static_fire"; // 8 Dec fix 3: "Static fire of Booster 23" / "Booster 23 static fire"
    if (!type) for (const [k, re, mode] of MILESTONES) {
      if (!re.test(t)) continue;
      if (k === "road_closure" && !require("./road-rules.js").isRoadClosureFor(t)) continue;
      if (k === "rollout" && require("./road-rules.js").isBuildingMove(t)) continue; // 8 Dec fix 6: a move between buildings (Gigabay, Mega Bay, Ring Yard) is never a rollout milestone
      if (mode === "sf") { if (SF_DONE.test(t) && !SF_HEDGE.test(t) && !isSfScrub(t) && !SF_FUTURE.test(t) && !SF_DOUBT.test(t)) { type = k; break; } continue; }
      if (mode === true && HEDGE.test(t)) continue;
      type = k; break;
    }
    // Follow-up 3: static-fire wording that is not a firing (scrub / stand-down / planned / NET / called off / hedged) is never
    // flight|launch_date — unless the post is about a launch itself (SF_LAUNCH_WORDS) — and falls to the existing minor type below.
    sfNews = /\bstatic[- ]?fir/i.test(t) && !SF_LAUNCH_WORDS.test(t) && (!type || type === "launch_date");
    if (sfNews) type = null;
    if (!type && ld && !sfNews) type = ld;
  }
  let milestone = !!type;
  if (!type) type = minorType(t); // non-firing static-fire news (sfNews) keeps the EXISTING minor key (Scripto 18:19)
  let vehicle = vehicleOf(t, vehicles, { ...ctx0, quoted_text: n.quoted_text, alt_text: n.alt_text, at: n.at || n.sent_at });
  if (milestone && (type === "static_fire" || type === "spin_prime") && /^[BS]\d+$/.test(vehicle)) { const subj = firingSubject(t, vehicles); if (subj && subj !== vehicle) vehicle = subj; } // R3
  if (split) vehicle = split.sf; // G3: the static fire's own vehicle, never the spin-primed one
  // PREVIEW (full-app) rehearsal fix: the T-60 "📡 Livestream ready" body names no vehicle or flight, so vehicleOf fell back to
  // "starship" and every flight shared one key (starship|livestream|<day>). staleCheck then treated Flight 16's alert as already
  // pushed because of Flight 15's sent 13 Nov row. Key it on the flight it is for (F16|livestream|<day>) when the caller knows it;
  // a repeat for the SAME flight on the same day is still a duplicate. Generic for every flight.
  if (type === "livestream" && Number.isInteger(ctx0.flight) && vehicle === "starship") vehicle = `F${ctx0.flight}`;
  // Test articles are never a flight-vehicle milestone (a test-tank cryo is not Ship 43 cryo_complete).
  let feedOnly = false;
  // Never demote a real milestone when the text also names an undotted flight vehicle.
  if ((TA.isTestArticleKey(vehicle) || TA.firstTestArticle(t)) && !TA.flightVehiclesIn(t).length) {
    if (milestone) { milestone = false; type = TA.isTestArticleFeedOnly(t, vehicle) ? ( /cryo/i.test(t) ? "cryo_progress" : "other") : (minorType(t) || "other"); }
    feedOnly = TA.isTestArticleFeedOnly(t, vehicle) || TA.isTestArticleKey(vehicle);
  }
  let date = ukDay(n.at || n.sent_at);
  if (type === "spin_prime" && milestone) date = Number.isFinite(Date.parse(n.event_at || "")) ? ukDay(n.event_at) : SF_YESTERDAY.test(t) ? prevUkDay(n.at || n.sent_at) : date; // R4: event day
  const out = { vehicle, type, milestone, rank: milestone ? 100 : MINOR_RANK[type] || 1, date, key: `${vehicle}|${type}|${date}`, feedOnly };
  if (split && type === "static_fire") out.also = [{ vehicle: split.sp, type: "spin_prime", note: "named in the same post; not pushed or keyed (one push per post)" }]; // G3
  // PREVIEW p16: a hold is deduped by the checker's own key hold:F<n>:<held T-0> (check-flights state.pushKeys). When the caller passes
  // it (hold_key) it is the policy key too; otherwise (check-road's feed path drops extra fields) the key is per push time, never per
  // UK day, so a second hold at a NEW T-0 on the same day is not mistaken for a duplicate.
  if (type === "launch_hold") out.key = n.hold_key || `F${Number.isInteger(ctx0.flight) ? ctx0.flight : "?"}|launch_hold|${n.at || n.sent_at || date}`;
  if (type === "launch_date") { // one push per new launch date / time, whichever feed (flight checker, Road card, news) says it first
    const tt = `${title} ${t}`; out.target = launchTarget(t) || launchTarget(title); out.confirmed = isConfirmed(tt);
    out.vehicle = "flight"; out.key = `flight|launch_date${out.target ? "@" + out.target : ""}|${date}`;
  }
  return out;
}
const sentRows = (h) => (h || []).filter((r) => r && r.verdict === "sent");
// a silent backfill leaves a dedupe_only row: it blocks a later push of the same vehicle|event|date, but is not a push (quiet window ignores it)
const dedupeRows = (h) => (h || []).filter((r) => r && !r.retracted && (r.verdict === "sent" || r.dedupe_only === true)); // retracted: a stale / wrong push fixed by hand, not an event
// A logged static-fire row → { vehicle, day (event day), variants, sent, dedupe, backfill, at } or null.
// New rows carry the 4-segment key; older rows (3-segment key "S43|static_fire|5 Dec") are read from their text, day from the key.
function sfRow(r, vehicles = []) {
  if (!r || r.retracted) return null;
  const k = String(r.key || "").split("|");
  let vehicle, day, variants;
  if (k[1] === "static_fire") { vehicle = k[0]; day = k[2]; variants = k[3] ? k[3].split("+") : null; }
  else if (!r.key) { const c = classify(r, { vehicles }); if (c.type !== "static_fire" || !c.milestone) return null; vehicle = c.vehicle; day = ukDay(r.event_at || r.at || r.sent_at); }
  else return null;
  if (!variants) { const v = sfVariants(r.body, vehicle); variants = v.length ? v : ["any"]; }
  const dedupe = r.verdict === "sent" || r.dedupe_only === true;
  return { vehicle, day, variants, sent: r.verdict === "sent", dedupe, backfill: r.dedupe_only === true && r.verdict !== "sent", at: r.event_at || r.at || r.sent_at, row: r };
}
// does a logged row cover this variant? a silent backfill marker (dedupe_only) stands for the card as it was filled: every firing that day
const sfCovers = (row, v) => row.backfill || row.variants.includes(v);
// "yesterday" in the post → the UK calendar day before it (calendar step, not a duration: no 24 h constant here)
const prevUkDay = (iso) => { const t = Date.parse(iso); if (!Number.isFinite(t)) return "?"; const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { year: "numeric", month: "numeric", day: "numeric", timeZone: "Europe/London" }).formatToParts(new Date(t)).map((x) => [x.type, x.value])); return ukDay(new Date(Date.UTC(+p.year, +p.month - 1, +p.day - 1, 12)).toISOString()); };
// Resolve a static-fire push against the log: variants (with inheritance), EVENT day, event time, 4-segment key.
function resolveStaticFire(n, cls, history, { vehicles = [] } = {}) {
  const at = n.at || n.sent_at;
  const rows = (history || []).map((r) => sfRow(r, vehicles)).filter((x) => x && x.vehicle === cls.vehicle);
  let eventAt = Number.isFinite(Date.parse(n.event_at || "")) ? n.event_at : null, how = eventAt ? "event_at" : null;
  let day = eventAt ? ukDay(eventAt) : SF_YESTERDAY.test(n.body || "") ? prevUkDay(at) : ukDay(at);
  if (!how && SF_YESTERDAY.test(n.body || "")) how = "yesterday";
  let variants = sfVariants(n.body, cls.vehicle), inherited = null;
  const specific = (x) => !x.variants.includes("any");
  let bareFull = false;
  if (!variants.length && SF_FULL.test(n.body || "")) { variants = ["multi"]; bareFull = true; } // R5: full duration, no count = the multi-engine firing (never single)
  if (!variants.length) {
    const src = rows.filter((x) => x.day === day && specific(x)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).pop();
    if (src) { variants = src.variants.slice(); inherited = src; } else variants = ["any"];
  }
  if (!eventAt) eventAt = how === "yesterday" ? null : at;
  return { variants, day, eventAt, how, inherited, bareFull, rows, key: `${cls.vehicle}|static_fire|${day}|${variants.join("+")}` };
}
// history: earlier log rows (notifications.json + this run). now: ms. Returns { push, reason, cls }
// big: SpaceX / Elon Flight N milestone or a correction (push-gate.js) → skips the quiet window (dedupe still applies)
// liftoffAt (optional, W1): the recorded liftoff time of the tracked flight (recordedLiftoff(road)); a loss counts from it as
// well as from the liftoff push in the history, so a T+3..T+8 loss posted before the first In Flight checker run is not lost.
function decide(n, history, { now = Date.now(), vehicles = [], big = false, flight = undefined, live = false, liftoffAt = null } = {}) {
  const anchors = [liftoffAt, liftoffFrom(history, now)].filter(Boolean);
  const cls = classify(n, { vehicles, flight, live, liftoffAt: anchors.length > 1 ? anchors : anchors[0] || null, now });
  // Fleet milestones (fleet.js, any vehicle / flight): ONE push per vehicle + milestone, ever. Never throttled by the quiet window.
  if (n.fleet_key) {
    const dup = (history || []).find((r) => r && !r.retracted && r.fleet_key === n.fleet_key && (r.verdict === "sent" || r.dedupe_only === true || /^shadow/.test(r.verdict || "")));
    const out = { ...cls, milestone: true, key: n.fleet_key, rank: 100 };
    return dup ? { push: false, reason: `duplicate ${n.fleet_key} (one push per vehicle + milestone)`, cls: out } : { push: true, reason: `vehicle milestone ${n.fleet_key} (one per vehicle + milestone; no quiet window)`, cls: out };
  }
  // Three-tier relevance model (push-tiers.js): when on, it alone decides what reaches a phone; the quiet-window promotion
  // and the "big" bypass below are never used. Off by default (PUSH_TIERS=1 or push-tiers.json {"on":true} to switch on).
  const tiers = require("./push-tiers.js");
  if (tiers.enabled()) { const t = tiers.decide({ ...n, at: n.at || n.sent_at }, history, { now, vehicles, flight: arguments[2] && arguments[2].flight }); return { push: t.push, reason: t.reason, cls: { ...cls, tier: t.tier, event: t.event, tierKey: t.key } }; }
  const sent = sentRows(history);
  // Item 8: exactly one "🏁 Flight N" result per flight, whatever the UK day; nothing else dedupes it and no quiet window applies
  if (cls.type === "flight_result") {
    const prior = dedupeRows(history).find((r) => { const c = classify(r, { vehicles }); return c.type === "flight_result" && c.vehicle === cls.vehicle; });
    return prior ? { push: false, reason: `duplicate ${cls.vehicle} result (one 🏁 per flight; already ${prior.verdict === "sent" ? "sent" : "logged"} ${prior.sent_at || prior.at || ""})`, cls } : { push: true, reason: `flight result ${cls.vehicle} (one per flight)`, cls };
  }
  // static fires: one alert per FIRING (variant + event day), see resolveStaticFire
  if (cls.type === "static_fire" && cls.milestone) {
    const sf = resolveStaticFire(n, cls, history, { vehicles });
    Object.assign(cls, { key: sf.key, date: sf.day, sf_variants: sf.variants, event_at: sf.eventAt, sf_how: sf.how || (sf.inherited ? `full duration / generic → ${sf.inherited.variants.join("+")}` : null) });
    const same = sf.rows.filter((x) => x.day === sf.day && x.dedupe);
    const coveredBy = sf.variants.map((v) => same.filter((x) => sfCovers(x, v)));
    if (coveredBy.every((c) => c.length)) {
      const allBackfill = coveredBy.every((c) => c.every((x) => x.backfill));
      if (!big) return { push: false, reason: allBackfill ? `already on the card (silent backfill ${sf.key}) — not a new event` : `duplicate ${sf.key}`, cls };
      if (coveredBy.some((c) => c.some((x) => x.sent)) && !/^Correction/.test(n.title || "")) return { push: false, reason: `duplicate ${sf.key}`, cls };
    } else if (same.length) {
      // a NEW firing on a day that already alerted: alerts only while fresh (no late / backfill alert after an outage)
      const evT = Date.parse(sf.eventAt || ""), ageMs = Number.isFinite(evT) ? now - evT : sf.how === "yesterday" ? Infinity : now - Date.parse(n.at || n.sent_at); // "yesterday" = no exact time → treated as late
      if (!(ageMs <= SF_LATE_MS)) return { push: false, reason: `late report of another ${cls.vehicle} firing on ${sf.day} (${sf.variants.join("+")}; ${Number.isFinite(ageMs) ? (ageMs / 3600e3).toFixed(1) + "h" : "unknown age"} old > ${SF_LATE_MS / 3600e3}h) — no backfill alert`, cls };
    }
  }
  const dup = cls.type === "static_fire" && cls.milestone ? null : dedupeRows(history).find((r) => (r.key || classify(r, { vehicles, flight, live }).key) === cls.key);
  if (dup && !big) return { push: false, reason: dup.dedupe_only ? `already on the card (silent backfill ${cls.key}) — not a new event` : `duplicate ${cls.key}`, cls };
  if (dup && big && dup.verdict === "sent" && !/^Correction/.test(n.title || "")) return { push: false, reason: `duplicate ${cls.key}`, cls };
  // a launch_date push that only repeats the last date / time already pushed (no confirmation upgrade) is not a new event
  if (cls.milestone && cls.type === "launch_date" && cls.target) {
    const prev = sent.map((r) => classify(r, { vehicles })).filter((c) => c.type === "launch_date" && c.target).pop();
    if (prev && prev.target === cls.target && !(cls.confirmed && !prev.confirmed)) return { push: false, reason: `launch date ${cls.target} already pushed — not a new event`, cls };
  }
  const tAll = `${n.title || ""} ${n.body || ""}`;
  if ((cls.feedOnly || (TA.isTestArticleKey(cls.vehicle) && TA.isTestArticleFeedOnly(tAll, cls.vehicle))) && !TA.flightVehiclesIn(tAll).length) {
    return { push: false, reason: `minor ${cls.type} — test article (feed only)`, cls };
  }
  if (cls.milestone) return { push: true, reason: `milestone ${cls.type}`, cls };
  if (big) return { push: true, reason: `big news / correction (skips the ${QUIET_WINDOW_HOURS}h quiet window)`, cls };
  const last = Math.max(-Infinity, ...sent.map((r) => Date.parse(r.sent_at)).filter(Number.isFinite));
  const quietH = (now - last) / 3600000;
  if (now - last < MINOR_QUIET_MS) return { push: false, reason: `minor ${cls.type} — a push went out ${quietH.toFixed(1)}h ago (quiet window ${QUIET_WINDOW_HOURS}h)`, cls };
  return { push: true, reason: `minor ${cls.type} after ${Number.isFinite(quietH) ? quietH.toFixed(1) + "h" : "no earlier"} quiet`, cls };
}
// Order a batch so milestones go first, then the single most significant minor (sendPush then keeps the rest silent).
function orderBatch(list, { vehicles = [] } = {}) {
  // same rank: a dedicated push ("🚀 Liftoff!") goes before a generic one ("Flight N update" / "🚀 Starship"), so for one event the dedicated one is sent and the generic is deduped
  const generic = (n) => (/^\s*(?:Flight \d+ update|🚀 Starship)\s*$/i.test(n.title || "") ? 1 : 0);
  return [...list].map((n, i) => ({ n, i, r: classify(n, { vehicles }).rank, g: generic(n) })).sort((a, b) => b.r - a.r || a.g - b.g || a.i - b.i).map((x) => x.n);
}
module.exports = { MINOR_QUIET_MS, sfVariants, firingSubject, isSpinPrime, isFiringLang, clauseEvents, splitSpinAndFire, isSfScrub, SF_FUTURE, sfRow, sfCovers, resolveStaticFire, SF_LATE_MS, recordedLiftoff, FINAL_RESULT_TITLE, stageOutcome, pointsElsewhere, FLIGHT_NUMS, RECAP_LEX, PAST_OUTCOME, QUIET_WINDOW_HOURS, LOSS_WINDOW_HOURS, classify, decide, orderBatch, vehicleOf, launchTarget, liftoffFrom };
