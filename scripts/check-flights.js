/* ─────────────────────────────────────────────────────────────
   Runs on a schedule (see .github/workflows/flight-checker.yml).
   Checks the real Starship flight data, compares it to what it
   saw last time, and — only if something actually changed —
   sends the right notification to everyone subscribed.

   It also watches for a flight's FINAL result (Success / Failure /
   Partial Failure). The first time that shows up for a flight, it:
     1. Asks the writer (xAI Grok) to write that flight's story (using the two most
        recent flights in app.js as a style reference)
     2. Adds the new flight into app.js's FLIGHTS list itself
     3. Commits and pushes that change straight to the repo
   Photos are picked up by filename; the highlights field is added
   empty (the card shows "Highlights coming soon") — Bernardo pastes
   the video link in by hand later. When the live feed's next flight moves
   on to a new number, the tracked flight is switched silently (no push):
   check-road.js sends "🚀 Road to Flight N" at 09:00 the next morning.

   Liftoff: when LL2 says "In Flight" (or "Deployed"), it sends
   "🚀 Liftoff!" once per flight. Date/status pushes are only ever about
   the same flight, and never show raw status codes.

   Offline test: node scripts/test-flights.js

   First-ever run: there's no "last time" yet, so it just saves
   today's data as the starting point. No notification fires on
   that first run, on purpose — otherwise everyone would get a
   push the moment this goes live, even though nothing changed.
   ───────────────────────────────────────────────────────────── */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const LL2_ENDPOINT = "https://ll.thespacedevs.com/2.3.0/launches/upcoming/?search=Starship&limit=10&mode=list"; // limit 10: the next NUMBERED flight is picked by scripts/next-flight.js, not "whatever LL2 lists first"
const APP_JS_PATH = path.join(__dirname, "..", "app.js");
const writer = require("./writer.js"); // xAI Grok only
const nextFlight = require("./next-flight.js");

function mapLL2Status(abbrev) {
  if (abbrev === "Go") return "confirmed";
  if (abbrev === "TBC") return "net";
  if (abbrev === "Hold") return "hold"; // batch 1: its own state. It used to map to "confirmed", so Go → Hold (same net) changed nothing and sent no push
  if (abbrev === "In Flight" || abbrev === "Deployed") return "inflight"; // liftoff happened, mission under way
  if (abbrev === "Success" || abbrev === "Failure" || abbrev === "Partial Failure") return "done";
  return "tbc";
}
// Words for the generic "Flight update" push: never a raw code.
const STATUS_WORDS = { confirmed: "Go for launch", hold: "On hold", net: "Estimated date only", tbc: "Date to be confirmed" };

// Only true once LL2 has an official final result — usually a few hours
// after liftoff, not instantly.
function mapOutcome(abbrev) {
  if (abbrev === "Success") return "success";
  if (abbrev === "Failure") return "failure";
  if (abbrev === "Partial Failure") return "partial";
  return null;
}

const OUTCOME_LABEL = { success: "Success", partial: "Partial", failure: "Failure" };

// e.g. "28 Sep 13:15" — in London time, auto-adjusting for BST/GMT
function fmtDateTime(iso) {
  const d = new Date(iso);
  const day = Number(d.toLocaleString("en-GB", { day: "numeric", timeZone: "Europe/London" }));
  const month = d.toLocaleString("en-GB", { month: "short", timeZone: "Europe/London" });
  const time = d.toLocaleString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Europe/London" });
  return `${day} ${month} ${time}`;
}

// LL2 only counts a time as real when its precision is second, minute or hour.
// Anything rougher (day, week, month, quarter, year...) is still an estimate.
function isExactTime(precision) {
  return precision === "SEC" || precision === "MIN" || precision === "HR";
}

// e.g. "19 Oct" for a day estimate, "Oct 2026" for a month/quarter/year one
function fmtEstimate(iso, precision) {
  if (isExactTime(precision)) return fmtDateTime(iso);
  const d = new Date(iso);
  if (!precision || precision === "DAY" || precision === "AM" || precision === "PM" || precision === "WK") {
    const day = Number(d.toLocaleString("en-GB", { day: "numeric", timeZone: "UTC" }));
    const month = d.toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
    return `${day} ${month}`;
  }
  let m = d.getUTCMonth();
  if (/^Q[1-4]$/.test(precision || "")) m = (Number(precision[1]) - 1) * 3;
  else if (precision === "H1" || precision === "Y") m = 0;
  else if (precision === "H2") m = 6;
  return new Date(Date.UTC(d.getUTCFullYear(), m, 1)).toLocaleString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
}

// UK calendar day of an ISO time ("2026-11-13"), for same-date comparisons.
function ukDayKey(iso) {
  if (!iso || !Number.isFinite(Date.parse(iso))) return "";
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

// Explicit Launch Library precision that is day or coarser (DAY, WK, month, quarter…).
// Empty or missing precision is not evidence. Midnight on the clock is never evidence.
function isCoarseOrPlaceholderPrecision(precision) {
  return !!precision && !isExactTime(precision);
}

// W2 (wet dress, 30 Nov): a push never invents a clock time. When Launch Library says the NET is only known to the day or
// coarser (DAY, AM/PM, WK, month, quarter…), print the date only, as "NET 3 Dec" (fmtEstimate); "3 Dec 00:00" was a
// placeholder midnight. An exact precision (SEC / MIN / HR), or a missing / unknown one, keeps the date + time as before.
function fmtWhen(iso, precision) {
  return isCoarseOrPlaceholderPrecision(precision) ? `NET ${fmtEstimate(iso, precision)}` : fmtDateTime(iso);
}

function fmtNetTime(iso) {
  const d = new Date(iso);
  const day = Number(d.toLocaleString("en-GB", { day: "numeric", timeZone: "Europe/London" }));
  const month = d.toLocaleString("en-GB", { month: "short", timeZone: "Europe/London" });
  const time = d.toLocaleString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Europe/London" });
  return `NET ${day} ${month} · ${time} UK`;
}

// Same UK date, upgrading a coarse / date-only precision to a real window time is not a delay.
// A genuine exact time that happens to be 00:00, or a prior entry with unknown precision, is a delay.
function isPlaceholderTimeUpgrade(prev, current) {
  return !!(prev && current && prev.date && current.date
    && isCoarseOrPlaceholderPrecision(prev.precision)
    && isExactTime(current.precision)
    && ukDayKey(prev.date) === ukDayKey(current.date));
}

// Pulls the last N `story:` blocks out of app.js as-is, just to give
// the writer a feel for the voice — not a full parse, doesn't need to be.
function recentStories(appJsText, count) {
  // only look inside the FLIGHTS list, and accept "…", '…' or `…`
  const start = appJsText.indexOf("const FLIGHTS = [");
  const end = appJsText.indexOf("\n];", start);
  const block = start >= 0 && end > start ? appJsText.slice(start, end) : appJsText;
  const re = /\bstory:\s*(["'`])((?:(?!\1)[^\\]|\\.)*)\1/g;
  const out = [...block.matchAll(re)].slice(-count).map((m) => m[2]);
  if (!out.length) console.warn("⚠️ No story: fields found in app.js FLIGHTS — the story writer gets no style examples.");
  return out;
}

// Writes Flight N's headline + story using Grok, in the same voice
// as the existing flights.
async function writeStory({ n, outcome, date, pad, block, booster, ship, missionDescription, styleExamples }) {
  const prompt = `Write a short recap for a real SpaceX Starship test flight, for a personal tracking app.

Facts:
- Flight number: ${n}
- Outcome: ${OUTCOME_LABEL[outcome]}
- Date: ${date}
- Pad: ${pad}
- Vehicle: ${block}, Booster ${booster}, Ship ${ship}
- Pre-launch mission plan (written BEFORE the flight): ${missionDescription || "(none available)"}

IMPORTANT: the mission plan above describes what SpaceX INTENDED to do, not what actually happened. Flights are often cut short or changed mid-mission. Do NOT state any planned detail (number of orbits, flight duration, splashdown location, etc.) as if it happened. Only state as fact the outcome and vehicle details listed above. If you are unsure whether something happened, leave it out and keep the recap short and general.

Wording rule: satellites and other payloads are always "deployed" (e.g. "deployed all 26 Starlink V3 satellites"), never "released".

Match this exact voice — plain, factual, past tense, 2–4 sentences, no hype or marketing language, no emoji. Here are the two most recent entries as a style reference:
${styleExamples.map((s, i) => `Example ${i + 1}: ${s}`).join("\n")}

Reply with ONLY valid JSON, nothing else, in this exact shape:
{"headline": "a short 4-8 word caption, no period", "story": "the 2-4 sentence recap"}`;

  // Same prompt for either writer; Grok also gets the shape as a strict JSON schema.
  // Grok only (writer.js). One attempt: if it fails, run() retries next run.
  const story = await writer.askJson(prompt, {
    maxTokens: 4096, claudeMaxTokens: 1024, attempts: 1, schemaName: "flight_story",
    schema: { type: "object", additionalProperties: false, properties: { headline: { type: "string" }, story: { type: "string" } }, required: ["headline", "story"] },
    extract: (t) => { const v = JSON.parse(t.replace(/```json|```/g, "").trim()); if (!v || typeof v.headline !== "string" || typeof v.story !== "string") throw new Error("not {headline, story}"); return v; },
  });
  console.log(`story written by ${story.writer}`);
  return { headline: story.headline, story: story.story };
}

// Is flight n already an entry in app.js FLIGHTS? (manual entries are never overwritten or doubled)
function flightInAppJs(appJsText, n) {
  const a = appJsText.indexOf("const FLIGHTS = ["), b = appJsText.indexOf("\n];", a);
  return a >= 0 && new RegExp(`\\{\\s*n:\\s*${Number(n)}\\s*,`).test(appJsText.slice(a, b));
}
function readRoadJson() { try { return JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "..", "road.json"), "utf8")); } catch { return {}; } }
// This flight's stage-result pushes already sent (mission alerts: alert_key "N|booster_result" / "N|ship_result").
function resultPushesFor(pushes, n) {
  return (Array.isArray(pushes) ? pushes : []).filter((p) => p && p.verdict === "sent" && new RegExp(`^${Number(n)}\\|(?:booster|ship)_result$`).test(String(p.alert_key || "")));
}
function readPushLog() { try { return JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "..", "notifications.json"), "utf8")).pushes || []; } catch { return []; } }
// One short push: the title plus the shortest confirmed result sentence (whole sentences only, never cut).
function logPush(n, label, results) {
  const title = `🏁 Flight ${n} — ${label}`;
  const body = (results || []).filter(Boolean).slice().sort((a, b) => a.length - b.length)[0] || "";
  return body ? { title, body } : { title, body: `Flight ${n} is in the log.` };
}
// Missing / not-final hero data: one review item (data/needs-review.json), nothing invented.
function flagStoryReview(n, reason) {
  try { require("./self-check.js").writeReview([{ type: "flight-story", item: `Flight ${n}`, msg: `Flight ${n} logged with an empty story: ${reason}`, reason: "the story is the final Style A hero paragraph, never a generated summary" }], require("path").join(__dirname, "..", "data", "needs-review.json")); }
  catch (e) { console.warn("could not write the review item:", e.message); }
}

// Inserts the new flight object right before FLIGHTS's closing "];",
// and bumps the "last checked" date at the top of the file.
function addFlightToAppJs(appJsText, flight) {
  const entry =
    `  { n: ${flight.n}, date: "${flight.date}", pad: "${flight.pad}", block: "${flight.block}", ` +
    `booster: "${flight.booster}", ship: "${flight.ship}", outcome: "${flight.outcome}",\n` +
    `    headline: "${flight.headline.replace(/"/g, '\\"')}",\n` +
    `    highlights: "",\n` +
    `    story: "${flight.story.replace(/"/g, '\\"')}" },\n`;

  const startIdx = appJsText.indexOf("const FLIGHTS = [");
  const closeIdx = appJsText.indexOf("\n];", startIdx);
  let updated = appJsText.slice(0, closeIdx) + "\n" + entry.trimEnd() + appJsText.slice(closeIdx);

  const today = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  updated = updated.replace(/const DATA_CHECKED = "[^"]*";/, `const DATA_CHECKED = "${today}";`);
  return updated;
}

function commitAndPush(flightN, label) {
  require("./gate.js").assertClean({ root: process.cwd(), files: ["app.js"] }); // deploy gate: a bad app.js write stops here
  // app.js + a story left for review (flagStoryReview). A queued run can start behind main: scripts/safe-commit.js
  // re-applies only this run's change on the newest main and retries (small backoff, this run only); a real conflict
  // skips cleanly (no rebase left behind, main untouched) and throws, as a failed push did before.
  const r = require("./safe-commit.js").commitAndPushSafe({ root: process.cwd(), files: ["app.js", "data/needs-review.json"], message: `Auto: log Flight ${flightN} (${label})` });
  if (r.status === "skipped") { console.log(`::warning::commit skipped: ${r.reason}`); throw new Error(`commit skipped, main untouched (${r.reason})`); }
}


// Fetch with a 20s timeout. ONE retry layer (this one; the global retry wrapper is bypassed, it used to stack: 3 x 3 = 9 calls on a 429):
// network error / HTTP 5xx → up to 3 tries (5s, 10s); HTTP 429 → no retry in this run (free LL2 limit is 15 calls/hour; the next run is 15 min away).
// Always sends an identifiable User-Agent (LL2 asks for one).
const UA = "StarshipTracker/1.0 (+https://8costinha8.github.io/starship-tracker/)";
function makeFetchJson({ fetchFn, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)), log = console.log, tries = 3 } = {}) {
  return async function fetchJson(url) {
    const f = fetchFn || (globalThis.fetch && (globalThis.fetch.__raw || globalThis.fetch));
    let lastErr;
    for (let i = 1; i <= tries; i++) {
      try {
        const r = await f(url, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(20000) });
        if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.status = r.status; try { e.retryAfter = r.headers && r.headers.get ? r.headers.get("retry-after") : null; } catch {} throw e; }
        return await r.json();
      } catch (err) {
        lastErr = err;
        log(`Try ${i} failed for ${url}: ${err.message}`);
        if (err.status === 429) { log("::warning::Launch Library rate limit (HTTP 429) — not retrying in this run"); break; }
        if (err.status && err.status < 500) break; // other 4xx: retrying cannot help
        if (i < tries) await sleep(5000 * i);
      }
    }
    throw lastErr;
  };
}
const fetchJson = makeFetchJson();

async function main() {
  // Dry run: proves the API key works and shows what the story would look
  // like, WITHOUT touching app.js, git, Firebase, or sending any notification.
  if (process.env.TEST_MODE === "true") {
    console.log("=== TEST MODE — nothing will be saved, committed, or sent ===");
    console.log(`writer: ${writer.writerLabel()} (${writer.writerModel()})`);
    const testFacts = {
      n: 9999, outcome: "success", date: new Date().toISOString(),
      pad: "Pad 2", block: "V3", booster: "B99", ship: "S99",
      missionDescription: "Test mission, used only to check the story-writer end to end.",
    };
    const appJsText = fs.readFileSync(APP_JS_PATH, "utf8");
    const styleExamples = recentStories(appJsText, 2);
    console.log(`Style reference pulled from app.js: ${styleExamples.length} example(s)`);
    styleExamples.forEach((st, i) => console.log(`  ${i + 1}. ${st.slice(0, 120)}…`));

    const { headline, story } = await writeStory({ ...testFacts, styleExamples });
    console.log("\nGenerated headline:", headline);
    console.log("Generated story:", story);

    const updated = addFlightToAppJs(appJsText, { ...testFacts, headline, story });
    const ok = updated.length > appJsText.length && updated.includes("n: 9999");
    console.log(ok
      ? "\n✅ Insertion into app.js text worked correctly. (Dry run only — nothing was saved.)"
      : "\n❌ Insertion FAILED — the text-matching didn't find the right spot. Flag this before relying on the real run.");
    return;
  }

  await run(liveDeps());
}

// Real Firebase + git. firebase-admin is only loaded here, so the offline test needs no install.
function liveDeps() {
  const admin = require("firebase-admin");
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  const db = admin.firestore();
  const stateRef = db.collection("app-state").doc("next-flight");
  return {
    health: require("./health.js"),
    fetchJson,
    async loadState() { const snap = await stateRef.get(); return snap.exists ? snap.data() : null; },
    async saveState(st) { await stateRef.set(st); },
    ll2Store: require("./ll2-cache.js").firestoreStore(db.collection("app-state").doc("ll2-cache")), // PREVIEW p19 shared LL2 cache + cap
    ll2FetchOnce: makeFetchJson({ tries: 1 }), // one network attempt per counted call (the cap counts every call)
    async stampRun(iso) { await stateRef.set({ checkedAt: iso, lastRunAt: iso }, { merge: true }); }, // a run that passed the cadence gate counts as a run for the dead-man's switch and the 15-min gate (merge: only these two fields change)
    writeNextLaunch: (snap, needsWrite) => { const f = path.join(__dirname, "..", "data", "next-launch.json"); let prev = null; try { prev = JSON.parse(fs.readFileSync(f, "utf8")); } catch {}
      if (needsWrite(prev, snap, Date.parse(snap.updatedAt))) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(snap, null, 2) + "\n"); } },
    writeHandoff: (h) => fs.writeFileSync(path.join(process.env.RUNNER_TEMP || require("os").tmpdir(), "starship-next-flight.json"), JSON.stringify(h)),
    readAppJs: () => fs.readFileSync(APP_JS_PATH, "utf8"),
    writeAppJs: (text) => fs.writeFileSync(APP_JS_PATH, text),
    commitAndPush,
    readRoad: readRoadJson,
    readPushes: readPushLog,
    flagReview: flagStoryReview,
    writeStory,
    // data-only message, so our own service worker decides exactly what to show
    // (one banner, our exact wording, tap opens the app)
    // Shared send path: the push is NOT sent from here. It is written to the Updates feed
    // (road.json) and queued in the runner's temp dir; check-road.js (next step, same job)
    // commits road.json and then sends it through push-sync's sendPush (visible first, logged).
    async push(notification) {
      const pushSync = require("./push-sync.js");
      const roadPath = path.join(__dirname, "..", "road.json");
      const road = JSON.parse(fs.readFileSync(roadPath, "utf8"));
      const n = pushSync.addFeedItem(road, { ...notification, kind: "flight", at: notification.at || new Date().toISOString() });
      fs.writeFileSync(roadPath, JSON.stringify(road, null, 2) + "\n");
      pushSync.queuePush(n);
      console.log(`Queued "${notification.title}" (Updates feed entry ${n.visible.id}); check-road.js commits it, then sends.`);
    },
    // Additive catch/deorbit hook. Existing tests do not pass missionAlert, so they never touch road.json.
    missionAlert: {
      sync: (args) => require("./mission-alert.js").syncFromChecker({
        roadPath: path.join(__dirname, "..", "road.json"),
        dispatch: (p) => require("./mission-alert.js").dispatchMissionAlert(p),
        ...args,
      }),
    },
    async sendNow(notification) {
      // delivery counts returned; a token is removed only on a definitive "not registered" error or 3 failures in a row (fcm-send.js)
      return require("./fcm-send.js").sendToSubscribers({ admin, db, message: (tokens) => require("./fcm-collapse.js").decorate({ tokens, notification: { title: notification.title, body: notification.body } }, notification), title: notification.title });
    },
  };
}

// One check: compare LL2 with last time, maybe log a finished flight, maybe push.
// Returns { notification, current } (used by scripts/test-flights.js).
async function run(deps) {
  const now = deps.now || (() => Date.now());
  // PREVIEW p18 cadence (option C): 5 min near launch / during a hold, 15 min otherwise. Decided from the saved state only (next
  // flight's T-0, hold, liftoff) BEFORE any Launch Library or xAI call; a skipped tick saves nothing. CHECKER_FORCE=1 always runs.
  const prev0 = await deps.loadState();
  let liftoffAt = null;
  try { const ma = prev0 && deps.readRoad ? (deps.readRoad() || {}).mission_alerts : null; if (ma && Number(ma.flight) === Number(prev0.n) && ma.liftoff_actual) liftoffAt = ma.liftoff_actual; } catch {}
  const tick = require("./checker-cadence.js").shouldRunTick({ now: now(), t0: prev0 && prev0.date, holdActive: !!(prev0 && (prev0.status === "hold" || prev0.raw === "Hold")), liftoffAt, lastRunAt: prev0 && prev0.lastRunAt });
  if (process.env.CHECKER_FORCE !== "1") {
    if (!tick.run) { console.log(`Cadence: ${tick.reason} — no Launch Library or xAI call this tick.`); return { notification: null, skipped: true, cadence: tick.cadence, reason: tick.reason }; }
    console.log(`Cadence: ${tick.reason}.`);
  }
  // Every run that proceeds past the cadence gate records lastRunAt (and checkedAt) once, on the existing stampRun write.
  // Early returns (no numbered flight, Launch Library down, 429 / backoff / error-cache) must not skip this, or the
  // 15-min gate keeps seeing "no previous run recorded" and the checker runs on every off-window tick. Merge only:
  // no other saved-state field is touched. No extra git commit (stampRun is a Firestore merge, not a repo write).
  const ranAt = new Date(now()).toISOString();
  if (deps.stampRun) { try { await deps.stampRun(ranAt); } catch {} }
  // 1. Get the real, current next-flight data (same source app.js uses)
  // PREVIEW p19: through the shared Launch Library cache + cap (scripts/ll2-cache.js) when deps.ll2Store is given (live runs).
  // 5-min window: pacing (p21 — fresh by default, reuse the previous tick's reading only when ≥ 7 calls this hour (p22), never twice in
  // a row); outside it: < 8 min reuse. Cap fully used → the run CONTINUES on the last good reading (p22, Scripto 19:11 UK): hand-off,
  // snapshot, dead-man stamp, livestream reminder, mission-alert hook and the state save still run; only the Launch-Library-driven
  // decisions are skipped (status / date changes, slip confirmation, result story) and the saved LL2 fields stay as they were. A 429 / backoff / error keeps the last good data but this
  // run makes no push and saves nothing (same as "Launch Library unavailable").
  const LC = require("./ll2-cache.js");
  const ll2Now = now(); // freeze the cap-window clock so get's log and the later peek share the decision timestamp
  const ll2Clock = () => ll2Now;
  const ll2Get = async (url) => {
    if (!deps.ll2Store) return deps.fetchJson(url); // deliberate bypass: no LC.get, so no ll2-cache line and no peek
    const r = await LC.get(url, { store: deps.ll2Store, fetchJson: deps.ll2FetchOnce || deps.fetchJson, now: ll2Clock, ...LC.optsFor(tick.cadence, "check-flights"), log: console.log });
    if (url === LL2_ENDPOINT) ll2Source = r.source;
    if (r.source === "cap-cache") { capStale = true; console.log(`Launch Library cap reached (${LC.LL2_CAP_PER_HOUR}/h) — last good reading (${Math.round(r.ageMs / 1000)} s old); no status / date decisions this tick.`); }
    if (r.source === "429-cache" || r.source === "backoff-cache" || r.source === "error-cache") { const e = new Error(`Launch Library ${r.source} (last good data kept, no push this run)`); e.ll2Cache = r.source; throw e; }
    return r.data;
  };
  let json, capStale = false, ll2Source = "network"; // p22: capStale = the hourly cap is full and the reading is the cached one
  try {
    json = await ll2Get(LL2_ENDPOINT);
  } catch (err) {
    if (deps.health) { try { deps.health.noteSource("ll2", false, err); } catch {} }
    // lastRunAt / checkedAt already stamped when this run passed the cadence gate
    console.log("Launch data unavailable right now — skipping this run, will retry in 15 min.");
    console.log(`::warning::Watchdog: Launch Library unavailable (${String(err && err.message || "").slice(0, 80)}) — flight checker skipped this run`); // visible on the run page, not silent
    return { notification: null };
  } finally {
    // Read-only peek of app-state/ll2-cache, at most once per run, after this run's LC.get. Never throws or blocks.
    if (deps.ll2Store) { try { await require("./ll2-cache-peek.js").logPeek(deps.ll2Store, { now: ll2Clock, log: console.log }); } catch {} }
  }
  if (deps.health && !capStale) { try { deps.health.noteSource("ll2", true); } catch {} }
  const pick = nextFlight.pickNext(json.results);
  const launch = pick.launch;
  if (!launch) {
    // lastRunAt / checkedAt already stamped when this run passed the cadence gate. Other saved-state fields stay untouched.
    // Pipeline fix 1: never track an unnumbered mission (HLS demo, Superbird…) as "the next flight". No push, saved state untouched.
    console.log(`No numbered next flight (${pick.reason}) — no date or status push this run.`);
    console.log(`::warning::Watchdog: LL2 has no numbered Starship flight (${pick.reason}) — flight checker made no date push`);
    return { notification: null, unresolved: true, reason: pick.reason };
  }

  const current = {
    n: pick.n,
    status: mapLL2Status(launch.status?.abbrev),
    date: launch.net,
    precision: launch.net_precision?.abbrev || "",
    outcome: mapOutcome(launch.status?.abbrev),
    raw: launch.status?.abbrev || "",
  };

  // Hand the next flight to check-road.js (same job) for its predicted date. No git, no push.
  if (deps.writeHandoff) {
    try { deps.writeHandoff({ n: current.n, status: launch.status?.abbrev || "", date: launch.net, precision: current.precision, at: new Date(now()).toISOString() }); } catch {}
  }

  // B3: snapshot for the app's Launch-Library-outage fallback (data/next-launch.json; committed by check-road.js, same job)
  if (deps.writeNextLaunch) {
    try { const snap = require("./next-launch-snapshot.js").snapshotOf(pick, deps.readRoad ? deps.readRoad() : null, now()); if (snap) deps.writeNextLaunch(snap, require("./next-launch-snapshot.js").needsWrite); } catch (e) { console.log(`next-launch snapshot skipped: ${e.message}`); }
  }

  // 2. Load what we saw last time we ran
  const prev = prev0; // loaded once at the top (cadence gate)
  // Batch 1 / P2: dead-man's switch (retrospective). Stamp this run in the checker's own state; if the previous run was long ago, record the missed runs.
  const gap = require("./deadman.js").gapInfo(prev && prev.checkedAt, now());
  current.checkedAt = ranAt;
  current.lastRunAt = ranAt; // already stamped at the start of this run (cadence gate); kept on the full save too
  if (gap.missed > 0) {
    console.log(`::warning::Dead-man: ${gap.missed} scheduled checker run(s) missed (last run ${gap.gapMin} min ago, expected every 15)`);
    if (deps.health) { try { deps.health.noteGap(gap); } catch {} }
  }

  if (!prev) {
    console.log("First run — no previous data to compare against. Saving today's data as the baseline.");
    await deps.saveState(current);
    return { notification: null, current };
  }

  let notification = null;
  // p22 full cap: the LL2 fields stay exactly as last saved (a repeated cached reading must never confirm a slip or change status)
  if (capStale && prev.n === current.n) for (const k of ["status", "date", "precision", "outcome", "raw", "pendingDate"]) { if (prev[k] === undefined) delete current[k]; else current[k] = prev[k]; }
  const sameFlight = prev.n === current.n;

  // Batch 1 (Rami-reported, verified): date pushes gated on status + precision, and debounced.
  //  - LL2 "TBD" = a placeholder date from unreliable sources: it never produces a "delayed" / "confirmed" / "new estimate" push.
  //  - A NET move while the status is not Go must be seen on two consecutive polls (15 min apart) before it pushes, unless T-0 is within 24 h
  //    (a real late scrub must not wait). Go changes, and everything near T-0, are immediate. While waiting, the old date stays the baseline.
  const dateMoved = sameFlight && prev.date !== current.date && current.status !== "inflight" && current.status !== "done";
  const tbdPlaceholder = dateMoved && current.raw === "TBD";
  let debounced = false;
  if (!capStale && dateMoved && !tbdPlaceholder && current.status !== "confirmed" && process.env.DATE_DEBOUNCE !== "off") {
    const soon = Math.abs(new Date(prev.date).getTime() - now()) < 24 * 3600000 || Math.abs(new Date(current.date).getTime() - now()) < 24 * 3600000;
    // p22: the second poll must be a NEW network reading — a reused cached one (8-min reuse / pacing) never confirms a slip
    if (!soon && (prev.pendingDate !== current.date || ll2Source !== "network")) { debounced = true; }
  }
  if (debounced) {
    console.log(`Flight ${current.n}: date moved ${prev.date} → ${current.date} (status ${current.raw || current.status}) — waiting for a second poll before any push.`);
    current.pendingDate = current.date; current.date = prev.date; current.precision = prev.precision || current.precision;
  } else if (prev.pendingDate && prev.pendingDate !== current.date) { /* flipped back: forget it */ }

  // 3. Has this flight's final result just come in, and have we not
  //    already handled it? If so, write the story and commit it —
  //    before anything else, since it changes what "current" means.
  if (!capStale && current.outcome && prev.storyWrittenFor !== current.n) {
    console.log(`Flight ${current.n} result confirmed (${current.outcome}) — writing its story.`);
    try {
      const full = await ll2Get(launch.url);
      const flightData = {
        n: current.n,
        outcome: current.outcome,
        date: current.date,
        pad: (full.pad?.name?.match(/Pad\s*(\d+)/i)?.[1] && `Pad ${full.pad.name.match(/Pad\s*(\d+)/i)[1]}`) || "",
        block: full.rocket?.configuration?.variant || "",
        booster: (full.rocket?.launcher_stage?.[0]?.launcher?.serial_number || "").replace(/^Booster\s*/i, "B"),
        ship: full.rocket?.spacecraft_stage?.[0]?.spacecraft?.serial_number || "",
        missionDescription: full.mission?.description || "",
      };

      const appJsText = deps.readAppJs();
      // 15 Nov rule (every flight): the story is the final Style A hero paragraph, carried over verbatim from road.json
      // (scripts/hero-story.js composes it with app.js's own hero code). Never a written / generic summary; a flight that
      // is already in FLIGHTS (a manual entry) is never overwritten; no final hero data → empty story, left for review.
      if (flightInAppJs(appJsText, current.n)) {
        console.log(`Flight ${current.n} is already in FLIGHTS — its story is kept as it is.`);
        current.storyWrittenFor = current.n;
      } else {
        let hero;
        try { hero = require("./hero-story.js").loggedStory(deps.readRoad ? deps.readRoad() : {}, current.n, { vehicles: [flightData.booster, flightData.ship].filter(Boolean) }); }
        catch (e) { hero = { story: "", reason: `hero composer failed: ${e.message}` }; }
        const styleExamples = recentStories(appJsText, 2);
        const { headline } = await deps.writeStory({ ...flightData, styleExamples }); // headline only; its story text is never used
        const story = hero.story;
        if (!story) { console.log(`Flight ${current.n}: ${hero.reason} — story left empty for review.`); if (deps.flagReview) deps.flagReview(current.n, hero.reason); }

        const updatedAppJs = addFlightToAppJs(appJsText, { ...flightData, headline, story });
        deps.writeAppJs(updatedAppJs);
        deps.commitAndPush(current.n, OUTCOME_LABEL[current.outcome]);

        current.storyWrittenFor = current.n;
        // Log-time push, short and sweet (15 Nov): one short line, "🏁 Flight N — Success" + the shortest confirmed result.
        // Never the whole paragraph, never the vague "story's up"; no final story → no push.
        // Item 8 (wet dress, 30 Nov): the 🏁 overall result is sent once per flight even when stage result pushes (mission lines
        // or ❌/✅/🌊 alerts) already went out: those name one stage, never the overall Success / Partial / Failure. push-policy
        // keys it on the flight (F<n>|flight_result), so it is never deduped by a stage sentence and never sent twice.
        const already = resultPushesFor(deps.readPushes ? deps.readPushes() : [], current.n);
        notification = !story ? null : logPush(current.n, OUTCOME_LABEL[current.outcome], hero.results);
        console.log(`Flight ${current.n} logged${notification ? ` and pushed${already.length ? ` (after ${already.length} stage result push(es))` : ""}` : " (no push: story left for review)"}.`);
      }
    } catch (err) {
      console.error("Story write/commit failed:", err);
      // fall through — still send the normal notifications below,
      // and we'll retry the story on the next run since storyWrittenFor
      // was never set.
    }
  } else if (prev.storyWrittenFor) {
    current.storyWrittenFor = prev.storyWrittenFor; // carry forward until it changes
  }
  if (prev.liftoffNotifiedFor != null && current.liftoffNotifiedFor == null) current.liftoffNotifiedFor = prev.liftoffNotifiedFor;
  // PREVIEW p16 hold announcement: sent-state keys (hold:F<n>:<held T-0>) carried forward; see hold-push.js
  const HP = require("./hold-push.js");
  current.pushKeys = HP.carryKeys(prev);
  const prevHoldKey = HP.holdKey(prev.n, prev.date);

  // 4. Work out what changed, if anything, and pick the right message
  //    (skipped if we already have a completion notification above)
  if (!notification && capStale) console.log("Full Launch Library cap — status / date changes not evaluated this tick (last good reading kept).");
  if (!notification && !capStale) {
    if (!sameFlight) {
      // A different flight is now first in LL2's list: switch silently.
      // (check-road.js sends "🚀 Road to Flight N" at 09:00 the next morning.)
      console.log(`Now tracking Flight ${current.n} (was ${prev.n}) — no push for the switch.`);
      // Pipeline fix 1: …unless the new flight arrives already with a real, confirmed time (Go + second/minute/hour precision).
      if (current.status === "confirmed" && isExactTime(current.precision) && new Date(current.date) > now()) notification = { title: "✅ Launch time confirmed", body: `Flight ${current.n} · ${fmtDateTime(current.date)}` };
    } else if (HP.holdHere(prev, current)) {
      // PREVIEW p16: on hold at an unchanged T-0 → one "⚠️ Launch on hold / New time TBC" per hold key, then silence while held
      const k = HP.holdKey(current.n, current.date);
      if (!HP.isSent(current.pushKeys, k)) { notification = { ...HP.HOLD_PUSH, hold_key: k }; current.pushKeys[k] = { verdict: "sent", at: new Date(now()).toISOString() }; }
      else console.log(`Flight ${current.n}: still on hold (${k} already sent) — no push.`);
    } else if (sameFlight && prev.status === "hold" && prev.date === current.date && current.status === "confirmed" && HP.isSent(current.pushKeys, prevHoldKey)) {
      // PREVIEW p16: the hold cleared with no new time (Go on the SAME T-0) → nothing more (no "✅ Launch time confirmed")
      console.log(`Flight ${current.n}: hold cleared at the same T-0 — no push.`);
    } else if (current.status === "inflight") {
      // Liftoff: one push per flight. No date/status pushes while in the air
      // (LL2 usually moves "net" to the real liftoff time at this point).
      if (current.liftoffNotifiedFor !== current.n) {
        notification = { title: "🚀 Liftoff!", body: `Flight ${current.n} is in the air · Watch now` };
        current.liftoffNotifiedFor = current.n;
      }
    } else if (current.status === "done") {
      // the result push is the 🏁 one above
    } else if (tbdPlaceholder) {
      console.log(`Flight ${current.n}: date moved to ${current.date} but LL2 says TBD (placeholder) — no push, in-app only.`);
    } else if (prev.date !== current.date && nextFlight.isCoarsePrecision(current.precision)) {
      // Pipeline fix 1: a month / quarter / year placeholder is not a date worth a push ("Now 30 Sept 01:00" for a 2027 estimate)
      console.log(`Flight ${current.n}: date moved to a ${current.precision}-precision placeholder (${current.date}) — no push.`);
    } else if (prev.date !== current.date) {
      const delayed = new Date(current.date) > new Date(prev.date);
      const timeUpgrade = isPlaceholderTimeUpgrade(prev, current);
      // Earlier date: only say "confirmed" when LL2 has an exact time.
      // A rough date (e.g. NET 19 Oct, no time yet) is just a new estimate.
      // A same-UK-date upgrade from an explicit day-or-coarser precision to a real
      // window time is a new estimate, not a delay (the calendar day did not slip).
      // Midnight alone, or unknown prior precision, is treated as a delay.
      notification = timeUpgrade
        ? current.status === "confirmed"
          ? { title: "✅ Launch time confirmed", body: fmtDateTime(current.date) }
          : { title: "📅 New estimated time", body: fmtNetTime(current.date) }
        : delayed
          ? { title: "🚧 Launch delayed", body: `Now ${fmtWhen(current.date, current.precision)}` }
          : isExactTime(current.precision)
            ? { title: "✅ Launch time confirmed", body: fmtDateTime(current.date) }
            : { title: "📅 New estimated date", body: `NET ${fmtEstimate(current.date, current.precision)}` };
    } else if (prev.status !== current.status && current.status === "confirmed") {
      notification = { title: "✅ Launch time confirmed", body: fmtWhen(current.date, current.precision) };
    } else if (prev.status !== current.status && STATUS_WORDS[current.status] && prev.status !== "inflight" && prev.status !== "done") {
      notification = { title: "⚠️ Flight update", body: `Now: ${STATUS_WORDS[current.status]}` };
    }
  }

  // PREVIEW p16: a liftoff or a date change (scrub / new time) due this run for a T-0 whose hold key is unsent wins: the hold key is
  // recorded as suppressed (never sent), so the same event never gets a hold push and a 🚧 / 🚀 push.
  if (sameFlight && notification && !HP.holdHere(prev, current) && !HP.isSent(current.pushKeys, prevHoldKey) && (prev.status === "hold" || current.raw === "Hold"))
    current.pushKeys[prevHoldKey] = { verdict: "suppressed", at: new Date(now()).toISOString(), by: notification.title };
  // PREVIEW p16: still on Hold after the T-0 moved (a 🚧 / new-time push this run) → the same hold event, so the new T-0's hold key is
  // recorded as suppressed too: no second hold push when Launch Library keeps "Hold" at the new date.
  if (sameFlight && notification && current.raw === "Hold" && prev.date !== current.date && current.status !== "inflight") {
    const nk = HP.holdKey(current.n, current.date);
    if (!HP.isSent(current.pushKeys, nk)) current.pushKeys[nk] = { verdict: "suppressed", at: new Date(now()).toISOString(), by: notification.title };
  }

  // 5. Livestream reminder — fires once, 60 minutes before liftoff
  const msUntilLaunch = new Date(current.date).getTime() - now();
  const alreadyNotifiedStream = prev.livestreamNotifiedFor === current.date;
  if (!notification && !alreadyNotifiedStream && current.status !== "inflight" && current.status !== "hold" && current.status !== "done" && msUntilLaunch > 0 && msUntilLaunch <= 60 * 60 * 1000) {
    notification = { title: "📡 Livestream ready", body: "Liftoff in 60 min - tap to watch" };
    current.livestreamNotifiedFor = current.date;
  } else if (prev.livestreamNotifiedFor) {
    current.livestreamNotifiedFor = prev.livestreamNotifiedFor; // carry it forward until the date changes
  }

  // 6. Send it
  if (notification) await deps.push(notification);
  else console.log("Checked — no change since last run.");

  // 6b. One dispatch hook for catch / deorbit mission alerts (due within 30 min, liftoff known).
  if (deps.missionAlert && typeof deps.missionAlert.sync === "function") {
    try { await deps.missionAlert.sync({ current, prev, now: now() }); }
    catch (e) { console.log(`mission-alert hook: ${e && e.message}`); }
  }

  // 7. Save today's data as the new "last known state" for next time
  await deps.saveState(current);
  return capStale ? { notification, current, capCache: true } : { notification, current };
}

module.exports = { run, makeFetchJson, UA, mapLL2Status, fmtDateTime, fmtWhen, addFlightToAppJs, flightInAppJs, resultPushesFor, logPush, isPlaceholderTimeUpgrade, fmtNetTime, ukDayKey };

if (require.main === module) { process.on("exit", () => console.log(writer.grokCallsLine())); }
if (require.main === module) {
  globalThis.fetch = require("./retry.js").withRetry(globalThis.fetch, { log: (m) => console.log(m) }); // 2 retries, short backoff
  let failure = null;
  main().catch((err) => { failure = err; console.error("Checker failed:", err); })
    .finally(async () => { require("./health.js").record("check-flights", { ok: !failure, error: failure }); if (!failure) await require("./deadman.js").ping(process.env.HEALTHCHECK_URL); /* inert unless the secret is wired (proposal) */ if (failure) process.exit(1); });
}
