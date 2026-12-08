/* static-fire-dedupe (tracker-2026-12-06, LOCAL CANDIDATE ONLY): one alert per static-fire FIRING, not one per vehicle + UK day.
   5 Dec: S43's single-engine alert (00:15 UK) silenced the six-engine firing (NSF 16:15) as "duplicate S43|static_fire|5 Dec".
   Frozen fixture: tests/fixtures/static-fire-dedupe/replay.json (copied from notifications.json / review-sources / road.json at
   29bf306; never re-read from live data). Runs the real push-gate.evaluate + push-policy.decide the way sendPush does, one checker run
   every 15 min, held posts retried next run. Offline: nothing fetched, sent or written.
   node tests/test-static-fire-dedupe.js */
process.env.PUSH_SHADOW = "0"; process.env.PUSH_TIERS = "0";
const path = require("path");
const S = path.join(__dirname, "..", "scripts");
const FX = require(path.join(__dirname, "fixtures", "static-fire-dedupe", "replay.json"));
const H = 3600e3, RUN = 15 * 60000;

// Replay one frozen sequence through gate + policy. libs = { gate, pp } (injectable, so the same harness can run another checkout).
async function replay(seq, libs = { gate: require(path.join(S, "push-gate.js")), pp: require(path.join(S, "push-policy.js")) }) {
  const { gate, pp } = libs, V = seq.vehicles;
  const history = seq.history_before.map((r) => ({ ...r })), state = { pending: [] }, out = [];
  const items = seq.items.map((x, i) => ({ ...x, i, n: { title: x.title, body: x.body, url: x.url, at: x.post_at, author: (String(x.url).match(/x\.com\/([^/]+)\//) || [])[1] || "" } }));
  const t0 = Math.min(...items.map((x) => Date.parse(x.run_at))), t1 = Math.max(...items.map((x) => Date.parse(x.run_at))) + 2 * H;
  const queue = [];
  for (let t = t0; t <= t1; t += RUN) {
    for (const it of items) if (!it.queued && Date.parse(it.run_at) <= t) { it.queued = true; queue.push(it); }
    const batch = queue.splice(0);
    const seen = items.filter((x) => Date.parse(x.post_at) <= t).map((x) => ({ text: x.body, created_at: x.post_at, url: x.url }));
    for (const it of pp.orderBatch(batch, { vehicles: V })) {
      const g = await gate.evaluate(it.n, { history, state, now: t, seenPosts: seen, vehicles: V, flight: seq.flight });
      if (g.action === "hold") { (it.holds = it.holds || []).push(new Date(t).toISOString()); queue.push(it); continue; }
      let row;
      if (g.action !== "send") row = { title: it.n.title, body: it.n.body, url: it.n.url, at: it.n.at, sent_at: new Date(t).toISOString(), verdict: `silent: stale — ${g.reason}`, stale: true };
      else {
        const d = pp.decide(g.n, history, { now: t, vehicles: V, big: !!g.big, flight: seq.flight });
        row = { title: it.n.title, body: it.n.body, url: it.n.url, at: it.n.at, sent_at: new Date(t).toISOString(), verdict: d.push ? "sent" : `silent: ${d.reason}`, key: d.cls.key, gate: g.reason };
      }
      history.push(row);
      out.push({ ...row, item: it, holds: it.holds || [] });
    }
  }
  return out;
}

let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
module.exports = { replay };

if (require.main === module) (async () => {
  const gate = require(path.join(S, "push-gate.js")), pp = require(path.join(S, "push-policy.js")), guards = require(path.join(S, "push-guards.js"));
  const V43 = ["B23", "S43"], V42 = ["B22", "S42"];
  const sent = (body, at, extra = {}) => ({ title: "x", body, at, sent_at: at, verdict: "sent", ...extra });
  const by = (rows, re) => rows.find((r) => re.test(r.body));
  const v = (r) => `${r.verdict}${r.key ? ` [${r.key}]` : ""}`;

  // ---------- 1. S43, 5 Dec (frozen): single sent, six-engine sent ONCE, the rest silent duplicates ----------
  const s43 = await replay(FX.s43);
  const sfRows = s43.filter((r) => /static fire/i.test(r.body));
  check(by(s43, /Ship 43 completed a single engine static fire/).verdict === "sent", `S43 00:12 LabPadre single-engine → sent (${v(by(s43, /Ship 43 completed a single engine/))})`);
  check(/^silent: duplicate S43\|static_fire\|5 Dec\|single$/.test(by(s43, /single-engine static fire at Massey/).verdict), `S43 00:11 NSF single-engine → silent duplicate (${v(by(s43, /single-engine static fire at Massey/))})`);
  check(by(s43, /six-engine static fire of Ship 43/).verdict === "sent" && by(s43, /six-engine static fire of Ship 43/).key === "S43|static_fire|5 Dec|multi", `S43 16:15 NSF six-engine → SENT as its own firing (${v(by(s43, /six-engine static fire of Ship 43/))})`);
  check(/^silent: duplicate S43\|static_fire\|5 Dec\|multi$/.test(by(s43, /full duration static fire at the Massey/).verdict), `S43 18:33 LabPadre full duration → silent duplicate of the six-engine firing (${v(by(s43, /full duration static fire at the Massey/))})`);
  const spx = by(s43, /Starship 43/);
  check(/^silent: stale — stale: already pushed 5 Dec \(S43 static_fire\)/.test(spx.verdict), `S43 SpaceX 6 Dec 17:15 recap → silent (stale: the 5 Dec six-engine already alerted) (${v(spx)})`);
  check(s43.filter((r) => r.verdict === "sent" && /static fire/i.test(r.body)).length === 2, `S43: exactly 2 static-fire alerts (single, six-engine) — got ${sfRows.filter((r) => r.verdict === "sent").length}`);
  // non-static rows of the same window keep their logged verdicts
  // non-static rows of the window: not touched by this change (the harness runs gate + policy only; the logged 01:15 deluge push is a
  // quiet-window minor here as it is on base code with the same harness — see REPORT.md)
  check(/^silent: minor other/.test(by(s43, /Propellant loading/).verdict) && /^silent: minor pad_work/.test(by(s43, /deluge/).verdict) && by(s43, /Gigabay/).verdict === "sent" && by(s43, /Gigabay/).key === "B24|other|5 Dec" /* 8 Dec fix 4 (Bernardo-approved): the Gigabay post is Booster 24, not B23 */, "S43 window: non-static rows keep 3-segment keys and their policy verdicts (propellant minor silent, deluge minor silent, B23 Gigabay sent)");

  // ---------- 2. S42, 27 Oct (frozen regression): 02:17 single and 21:45 six-engine are two firings ----------
  const s42 = await replay(FX.s42);
  check(by(s42, /single-engine static fire test at Massey/).verdict === "sent", `S42 27 Oct 02:17 single-engine → sent (${v(by(s42, /single-engine static fire test at Massey/))})`);
  check(by(s42, /six-engine static fire test at Massey/).verdict === "sent" && by(s42, /six-engine static fire test at Massey/).key === "S42|static_fire|27 Oct|multi", `S42 27 Oct 21:45 six-engine → sent (another firing, same day, fresh) (${v(by(s42, /six-engine static fire test at Massey/))})`);
  check(/^silent: duplicate S42\|static_fire\|27 Oct\|single\+multi$/.test(by(s42, /both its single- and six-engine/).verdict), `S42 23:59 NSF 'both single- and six-engine' → silent duplicate (both firings already alerted) (${v(by(s42, /both its single- and six-engine/))})`);
  check(/^silent: duplicate S42\|static_fire\|27 Oct\|single\+multi$/.test(by(s42, /completed both static fires/).verdict), `S42 23:59 'both static fires' (28 Oct 13:45 catch-up) → silent duplicate (generic inherits the day's firings) (${v(by(s42, /completed both static fires/))})`);
  check(/^silent: stale — stale: already pushed 27 Oct \(S42 static_fire\)/.test(by(s42, /full duration six-engine static fire and deorbit/).verdict), `S42 28 Oct 16:10 SpaceX 'full duration six-engine' → silent recap of the 27 Oct six-engine alert (${v(by(s42, /full duration six-engine static fire and deorbit/))})`);

  // ---------- 3. variants (sfVariants / classify) ----------
  const vv = (t, veh = "S43") => pp.sfVariants(t, veh).join("+") || "(none)";
  check(vv("Ship 43 completed a single engine static fire.") === "single" && vv("single-engine") === "single" && vv("fired one Raptor") === "single", "variant single: 'single engine', 'single-engine', 'one Raptor'");
  check(vv("SpaceX conducted a six-engine static fire of Ship 43.") === "multi" && vv("fired all 6 Raptors") === "multi" && vv("a three-engine static fire") === "multi", "variant multi: six-engine / all 6 Raptors / three-engine");
  check(vv("both its single- and six-engine static fire tests") === "single+multi", "'both single- and six-engine' → single+multi");
  check(vv("Booster 23 static fire complete.", "B23") === "booster" && vv("a 33-engine static fire") === "booster" && vv("spin prime and static fire") === "(none)", "variant booster: any B## / 33-engine; spin prime is NOT a static-fire variant (own type, R4)");
  check(vv("Ship 43 completed a full duration static fire at the Massey outpost.") === "(none)", "full duration alone is a qualifier (no variant of its own)");
  check(pp.classify({ body: "Full duration six-engine static fire with Starship 43", at: "2026-12-06T17:15:49Z" }, { vehicles: V43 }).key === "S43|static_fire|6 Dec", "'Full duration … static fire with Starship 43' → an S43 static fire (full duration = it happened; Starship 43 = tracked S43)");
  check(pp.classify({ body: "Full duration six-engine static fire with Starship 43", at: "2026-12-06T17:15:49Z" }, { vehicles: ["B24", "S44"] }).vehicle === "starship", "'Starship 43' is S43 only while S43 is a tracked vehicle");
  check(!pp.classify({ body: "Ship 43 is being prepared ahead of a full duration static fire.", at: "2026-12-06T10:00Z" }, { vehicles: V43 }).milestone && !pp.classify({ body: "Road closed for a full duration static fire of Ship 43.", at: "2026-12-06T10:00Z" }, { vehicles: V43 }).milestone, "hedged full duration ('ahead of a full duration static fire', 'closed for a full duration static fire') is not a firing");

  // ---------- 4. sfRow: every path ----------
  check(pp.sfRow({ ...sent("x", "2026-12-05T00:12Z"), retracted: true, key: "S43|static_fire|5 Dec|single" }) === null, "sfRow: retracted row → null");
  check(pp.sfRow(null) === null, "sfRow: no row → null");
  const r4 = pp.sfRow(sent("x", "2026-12-05T16:15Z", { key: "S43|static_fire|5 Dec|single+multi" }));
  check(r4 && r4.day === "5 Dec" && r4.variants.join("+") === "single+multi" && r4.sent && r4.dedupe && !r4.backfill, "sfRow: 4-segment key → day + variants from the key");
  const r3 = pp.sfRow(sent("Ship 43 completed a single engine static fire.", "2026-12-05T00:12Z", { key: "S43|static_fire|5 Dec" }));
  check(r3 && r3.variants.join() === "single" && r3.day === "5 Dec", "sfRow: legacy 3-segment key → variant read from the text");
  const r3a = pp.sfRow({ verdict: "silent: backfill (no push)", dedupe_only: true, body: "Ship 42 completed its static fires.", at: "2026-10-27T21:45:25Z", key: "S42|static_fire|27 Oct" });
  check(r3a && r3a.variants.join() === "any" && r3a.backfill && !r3a.sent, "sfRow: legacy backfill marker with no engine count → 'any', backfill");
  check(pp.sfRow(sent("Ship 43 completed a six-engine static fire.", "2026-12-05T16:15Z"), V43).variants.join() === "multi", "sfRow: keyless row → classified from its text");
  check(pp.sfRow(sent("Ship 43 rolled to Massey's.", "2026-12-05T16:15Z"), V43) === null, "sfRow: keyless row that is not a static fire → null");
  check(pp.sfRow(sent("x", "2026-12-05T16:15Z", { key: "S43|other|5 Dec" })) === null, "sfRow: keyed row of another type → null");

  // ---------- 5. resolveStaticFire: event day + inheritance ----------
  const cls = (body, at) => pp.classify({ body, at }, { vehicles: V43 });
  const rs = (n, h) => pp.resolveStaticFire(n, cls(n.body, n.at), h, { vehicles: V43 });
  let r = rs({ body: "Ship 43 completed a six-engine static fire.", at: "2026-12-06T01:00Z", event_at: "2026-12-05T16:15Z" }, []);
  check(r.day === "5 Dec" && r.how === "event_at" && r.key === "S43|static_fire|5 Dec|multi", `event_at wins over the post day (${r.key})`);
  r = rs({ body: "Ship 43 completed a six-engine static fire yesterday.", at: "2026-12-06T09:00Z" }, []);
  check(r.day === "5 Dec" && r.how === "yesterday" && r.eventAt === null, `'yesterday' → the UK day before the post (${r.key})`);
  r = rs({ body: "Ship 43 completed a full duration static fire.", at: "2026-12-05T18:33Z" }, [sent("Ship 43 completed a single engine static fire.", "2026-12-05T00:12Z", { key: "S43|static_fire|5 Dec|single" }), { verdict: "silent: duplicate S43|static_fire|5 Dec", body: "SpaceX conducted a six-engine static fire of Ship 43.", at: "2026-12-05T16:15Z", key: "S43|static_fire|5 Dec" }]);
  check(r.variants.join() === "multi" && r.bareFull, `bare full duration = multi (R5), same as the day's six-engine firing (→ ${r.variants})`);
  r = rs({ body: "Ship 43 completed a full duration static fire.", at: "2026-12-05T18:33Z" }, [sent("Ship 43 completed a six-engine static fire.", "2026-12-04T16:15Z", { key: "S43|static_fire|4 Dec|multi" })]);
  check(r.variants.join() === "multi" && r.bareFull && r.day === "5 Dec", "bare full duration with no firing that day → multi on its own event day (R5), never 'any'");
  r = rs({ body: "Ship 43 completed a full duration static fire.", at: "2026-12-05T20:00Z" }, [sent("Ship 43 completed a single engine static fire.", "2026-12-05T00:12Z", { key: "S43|static_fire|5 Dec|single" })]);
  check(r.variants.join() === "multi", "bare full duration after ONLY a single-engine firing → multi, never folds into single (R5, Proof C2/C2b)");
  r = rs({ body: "Ship 43 completed a full duration six-engine static fire.", at: "2026-12-05T18:33Z" }, [sent("Ship 43 completed a single engine static fire.", "2026-12-05T00:12Z", { key: "S43|static_fire|5 Dec|single" })]);
  check(r.variants.join() === "multi" && !r.inherited, "full duration WITH an engine count → that count (a different firing from the single-engine one)");

  // ---------- 6. decide: every return of the static-fire branch ----------
  const now5 = Date.parse("2026-12-05T17:00Z");
  const single = sent("Ship 43 completed a single engine static fire.", "2026-12-05T00:12:41Z", { sent_at: "2026-12-05T00:15:41Z", key: "S43|static_fire|5 Dec" });
  const six = { title: "🚀 Starship", body: "SpaceX conducted a six-engine static fire of Ship 43.", at: "2026-12-05T16:15:43Z" };
  let d = pp.decide(six, [single], { now: now5, vehicles: V43 });
  check(d.push && d.reason === "milestone static_fire" && d.cls.key === "S43|static_fire|5 Dec|multi", `(a) new firing, same day, fresh → push (${d.reason}; ${d.cls.key})  [5 Dec root cause fixed]`);
  d = pp.decide({ ...six, body: "Ship 43 completed a single-engine static fire at Massey's." }, [single], { now: now5, vehicles: V43 });
  check(!d.push && d.reason === "duplicate S43|static_fire|5 Dec|single", `(b) same firing again, not big → duplicate (${d.reason})`);
  const marker = { title: "Static fires", body: "Ship 43 completed its static fires.", at: "2026-12-05T16:00Z", sent_at: "2026-12-05T16:30Z", verdict: "silent: backfill (no push)", dedupe_only: true, key: "S43|static_fire|5 Dec" };
  d = pp.decide(six, [marker], { now: now5, vehicles: V43 });
  check(!d.push && /^already on the card \(silent backfill S43\|static_fire\|5 Dec\|multi\)/.test(d.reason), `(c) a silent backfill marker covers every firing of its day → 'already on the card' (${d.reason})`);
  d = pp.decide({ ...six, body: "Ship 43 completed a six-engine static fire.", url: "https://x.com/SpaceX/status/1" }, [single, sent("SpaceX conducted a six-engine static fire of Ship 43.", "2026-12-05T16:15:43Z", { key: "S43|static_fire|5 Dec|multi" })], { now: now5, vehicles: V43, big: true });
  check(!d.push && d.reason === "duplicate S43|static_fire|5 Dec|multi", `(d) big (SpaceX) repeat of an ALERTED firing → duplicate (${d.reason})`);
  d = pp.decide(six, [marker], { now: now5, vehicles: V43, big: true });
  check(d.push, `(e) big post over a backfill marker only → still pushes, as before (${d.reason})`);
  d = pp.decide({ ...six, title: "Correction · Static fires" }, [sent("SpaceX conducted a six-engine static fire of Ship 43.", "2026-12-05T16:15:43Z", { key: "S43|static_fire|5 Dec|multi" })], { now: now5, vehicles: V43, big: true });
  check(d.push, `(f) big Correction of an alerted firing → not blocked by the dedupe, as before (${d.reason})`);
  d = pp.decide(six, [single], { now: Date.parse("2026-12-05T22:16Z"), vehicles: V43 });
  check(!d.push && /^late report of another S43 firing on 5 Dec \(multi; 6\.0h old > 6h\) — no backfill alert$/.test(d.reason), `(g) new firing on a day that alerted, found > 6 h later (catch-up) → silent, no backfill alert (${d.reason})`);
  d = pp.decide(six, [single], { now: Date.parse("2026-12-05T22:15Z"), vehicles: V43 });
  check(d.push, `(g') same post 5h59 after the firing → still alerts (inside the window) (${d.reason})`);
  d = pp.decide({ ...six, body: "Ship 43 completed a six-engine static fire yesterday.", at: "2026-12-06T08:00Z" }, [single], { now: Date.parse("2026-12-06T08:15Z"), vehicles: V43 });
  check(!d.push && /late report .*unknown age|Infinity|late report/.test(d.reason), `(h) 'yesterday' new firing on a day that alerted (no exact time) → treated as late (${d.reason})`);
  d = pp.decide(six, [], { now: now5, vehicles: V43 });
  check(d.push && d.reason === "milestone static_fire", `(i) first firing of the day → milestone push (unchanged) (${d.reason})`);
  d = pp.decide({ ...six, body: "Ship 43 completed a static fire." }, [sent("Ship 43 completed a static fire.", "2026-12-05T10:00Z", { key: "S43|static_fire|5 Dec|any" })], { now: now5, vehicles: V43 });
  check(!d.push && d.reason === "duplicate S43|static_fire|5 Dec|any", `(j) generic after generic, same day → duplicate (${d.reason})`);
  d = pp.decide(six, [sent("Ship 43 completed a static fire.", "2026-12-05T10:00Z", { key: "S43|static_fire|5 Dec|any" })], { now: now5, vehicles: V43 });
  check(d.push, `(k) judgement: a six-engine report after a sent GENERIC one the same day → alerts (generic did not say which firing) (${d.reason})`);
  d = pp.decide({ title: "t", body: "Ship 43 moves to Massey's.", at: "2026-12-05T16:00Z" }, [single], { now: now5, vehicles: V43 });
  check(d.cls.key === "S43|other|5 Dec", "(l) non-static types keep the 3-segment key vehicle|type|day (no change)");

  // ---------- 7. staleCheck (push-gate.js:47): variant-aware on later days ----------
  const sixSent = sent("SpaceX conducted a six-engine static fire of Ship 43.", "2026-12-05T16:15:43Z", { sent_at: "2026-12-05T17:00Z", key: "S43|static_fire|5 Dec|multi" });
  let st = gate.staleCheck({ body: "Full duration six-engine static fire with Starship 43", at: "2026-12-06T17:15:49Z", url: "https://x.com/SpaceX/status/2129625872361525345" }, [single, sixSent], { vehicles: V43 });
  check(st.stale && /already pushed 5 Dec/.test(st.reason), `staleCheck: next-day recap of an alerted firing → stale (${st.reason})`);
  st = gate.staleCheck({ body: "Ship 43 completed a six-engine static fire.", at: "2026-12-06T13:00Z" }, [single], { vehicles: V43 });
  check(!st.stale, "staleCheck: a DIFFERENT firing on a later day (single 5 Dec → six-engine 6 Dec) is not stale");
  st = gate.staleCheck({ body: "Ship 43 completed a six-engine static fire.", at: "2026-12-06T13:00Z" }, [{ ...single, key: "S43|static_fire|5 Dec" }, { ...sixSent, key: "S43|static_fire|5 Dec" }], { vehicles: V43 });
  check(st.stale, "staleCheck: legacy 3-segment rows are read from their text (six-engine 5 Dec → stale on 6 Dec)");
  st = gate.staleCheck({ body: "Ship 43 completed a static fire.", at: "2026-12-06T13:00Z" }, [single], { vehicles: V43 });
  check(st.stale, "staleCheck: a generic ('any') static fire keeps the old rule: any earlier-day alert → stale");
  st = gate.staleCheck({ body: "Ship 43 completed a second six-engine static fire.", at: "2026-12-06T13:00Z" }, [single, sixSent], { vehicles: V43 });
  check(!st.stale, "staleCheck: 'second' wording → a new test, not stale (unchanged)");
  st = gate.staleCheck({ body: "Booster 22 completes its static fire.", at: "2026-10-29T02:10Z" }, [sent("Booster 22 completed its static fire at the launch site.", "2026-10-25T11:45:42Z")], { vehicles: V42 });
  check(st.stale, "staleCheck: booster recap on a later day stays stale (booster = one variant)");

  // ---------- 8. catch-up after an X outage + the freshness rule ----------
  // push-gate.js:97: a post already older than the hold (2 × 15 min) does not wait again
  const st0 = { pending: [] };
  const lateNew = { title: "💥 Static fires", body: "Ship 43 completed a six-engine static fire at Massey's.", at: "2026-12-06T13:00:00Z", url: "https://x.com/NASASpaceflight/status/9000000000000000001", author: "NASASpaceflight" };
  let g = await gate.evaluate(lateNew, { history: [single], state: st0, now: Date.parse("2026-12-06T17:30Z"), vehicles: V43 });
  d = pp.decide(g.n, [single], { now: Date.parse("2026-12-06T17:30Z"), vehicles: V43, big: !!g.big });
  check(g.action === "send" && /older than the hold/.test(g.reason) && d.push, `catch-up (6 Dec outage 11:30–17:15): a genuinely new firing posted 13:00, found 17:30 (4.5 h) → alerts, no extra wait (${g.reason}; ${d.reason})`);
  const sameDayLate = { ...lateNew, body: "SpaceX conducted a six-engine static fire of Ship 43.", at: "2026-12-05T16:15:43Z" };
  g = await gate.evaluate(sameDayLate, { history: [single], state: { pending: [] }, now: Date.parse("2026-12-06T17:30Z"), vehicles: V43 });
  d = pp.decide(g.n, [single], { now: Date.parse("2026-12-06T17:30Z"), vehicles: V43, big: !!g.big });
  check(g.action === "send" && !d.push && /no backfill alert/.test(d.reason), `catch-up: the 5 Dec six-engine post found only on 6 Dec 17:30 (25 h) → silent, no backfill alert (${d.reason})`);
  // the 6 h value is push-guards.js:71 G2 (enforced only with PUSH_GUARDS=on; live default warn = annotate only): same threshold
  check(pp.SF_LATE_MS === 6 * H, "SF_LATE_MS = 6 h (the push-guards.js G2 value; no timing value changed)");
  const g2 = (mode, ageH) => { const prev = process.env.PUSH_GUARDS; process.env.PUSH_GUARDS = mode; try { return guards.evaluate({ ...lateNew, at: new Date(Date.parse("2026-12-06T17:30Z") - ageH * H).toISOString() }, { history: [], now: Date.parse("2026-12-06T17:30Z"), road: { flight: 16, vehicles: V43 } }); } finally { if (prev === undefined) delete process.env.PUSH_GUARDS; else process.env.PUSH_GUARDS = prev; } };
  const on61 = g2("on", 6.1), on59 = g2("on", 5.9), warn61 = g2("warn", 6.1);
  check(on61.action === "silent" && on61.rule === "G2" && on59.action !== "silent", `G2 freshness (push-guards.js:71): 6.1 h old → silent under PUSH_GUARDS=on, 5.9 h → allowed (${on61.reason})`);
  check(warn61.action === "allow" && warn61.would === "silent" && warn61.rule === "G2", "G2 under the live default PUSH_GUARDS=warn: the 6.1 h post is only annotated, still allowed (UNCHANGED — enforcing it is Bernardo's call)");

  // ---------- 9. Scripto rulings 18:03 / 18:06 UK ----------
  const C = (body, veh = V43, at = "2026-12-05T12:00Z") => pp.classify({ body, at }, { vehicles: veh });
  // R1 firing language → static_fire (never |other|), with variants
  for (const [t, veh, want] of [["Ship 42 fired 1 Raptor.", V42, "S42|static_fire"], ["Ship 42 fired all 6 Raptors.", V42, "S42|static_fire"], ["Ship 43 fired all six Raptors at Massey's.", V43, "S43|static_fire"], ["Ship 43 completed a six-engine firing at Massey's.", V43, "S43|static_fire"], ["Ship 43 lit its engines at Massey's.", V43, "S43|static_fire"]])
    check(C(t, veh).milestone && C(t, veh).key.startsWith(want + "|"), `R1 firing language '${t}' → ${C(t, veh).key}`);
  check(vv("Ship 42 fired 1 Raptor.", "S42") === "single" && vv("Ship 42 fired all 6 Raptors.", "S42") === "multi", "R1 variants: 'fired 1 Raptor' = single, 'fired all 6 Raptors' = multi");
  // R1 negatives: launches, flights, landings, in-flight burns, hedges never become static fires
  for (const t of ["Ship 43 fired its Raptors for the deorbit burn.", "Booster 23 lit all 33 engines at liftoff.", "Super Heavy lit its engines for the boostback burn.", "Ship 43 relit a Raptor in space.", "Starship launched and Ship 43 fired all six Raptors during ascent.", "Ship 43 landed after firing its engines.", "Ship 43 will fire all six Raptors tomorrow.", "Ship 43 is expected to fire its engines.", "Flight 16 lifted off; the booster performed its boostback burn.", "Ship 43 fired its engines in orbit."])
    check(C(t).type !== "static_fire" && C(t).type !== "spin_prime", `R1 negative: '${t}' is not a static fire (${C(t).key})`);
  // R2 recap of a known firing never pushes (Proof C7 wording), event day from event_at
  const recap = { title: "🚀 Starship", body: "Yesterday's six-engine static fire of Ship 43 at Massey's was another step toward Flight 16.", at: "2026-12-06T17:15:00Z", event_at: "2026-12-05T16:15:00Z", url: "https://x.com/SpaceX/status/9100000000000001301", author: "SpaceX" };
  check(C(recap.body).type === "static_fire", "R2 past-tense mention ('Yesterday's … static fire … was another step') is a known firing, not 'other'");
  g = await gate.evaluate(recap, { history: [single, sixSent], state: { pending: [] }, now: Date.parse("2026-12-06T17:25Z"), vehicles: V43 });
  d = g.action === "send" ? pp.decide(g.n, [single, sixSent], { now: Date.parse("2026-12-06T17:25Z"), vehicles: V43, big: !!g.big }) : { push: false, reason: g.reason, cls: {} };
  check(!d.push && !/\|other\|/.test(d.cls.key || ""), `R2 recap of the alerted 5 Dec six-engine firing → silent (${d.reason})`);
  check(C("Today's static fire attempt was scrubbed.").type !== "static_fire", "R2 negative: a scrubbed attempt is not a firing");
  // R3 subject vehicle
  check(pp.firingSubject("After Ship 42's static fires in October, Ship 43 completed its single-engine static fire today.", V43) === "S43" && C("After Ship 42's static fires in October, Ship 43 completed its single-engine static fire today.").vehicle === "S43", "R3 'After Ship 42's static fires…, Ship 43 completed…' → S43 (subject of the firing verb)");
  check(C("SpaceX conducted a six-engine static fire of Ship 43.").vehicle === "S43" && C("Booster 23 completed a 33-engine static fire while Ship 43 waited at Massey's.").vehicle === "B23", "R3 passive ('… of Ship 43') keeps S43; 'Booster 23 completed … while Ship 43 …' keeps B23");
  check(C("Ship 43.1 completed a static fire.").vehicle !== "S43", "R3 never turns a test tank (S43.1) into S43");
  // R4 spin prime
  for (const t of ["Booster 23 completed a spin prime test at the launch site.", "Booster 23 performed a spin prime ahead of its static fire.", "Booster 23 spin prime static fire complete."])
    check(C(t).key === "B23|spin_prime|5 Dec" && C(t).milestone, `R4 '${t}' → ${C(t).key}`);
  for (const t of ["Road closed for Booster 23 spin prime.", "Booster 23 is preparing for a potential spin prime.", "Booster 23 completed a 33-engine static fire after its spin prime."])
    check(C(t).type !== "spin_prime", `R4 negative: '${t}' is not a spin prime (${C(t).key})`);
  check(pp.classify({ body: "Booster 23 completed a spin prime yesterday.", at: "2026-12-06T09:00Z" }, { vehicles: V43 }).key === "B23|spin_prime|5 Dec" && pp.classify({ body: "Booster 23 completed a spin prime.", at: "2026-12-06T09:00Z", event_at: "2026-12-04T20:00Z" }, { vehicles: V43 }).key === "B23|spin_prime|4 Dec", "R4 spin_prime keys on the EVENT day (event_at / yesterday)");
  const sp = { title: "🚀 Starship", body: "Booster 23 completed a spin prime test at the launch site.", at: "2026-12-05T10:00Z", url: "https://x.com/LabPadre/status/1", author: "LabPadre" };
  const b33 = sent("Booster 23 completed a 33-engine static fire at the launch site.", "2026-12-05T08:00Z", { key: "B23|static_fire|5 Dec|booster" });
  d = pp.decide(sp, [b33], { now: Date.parse("2026-12-05T10:10Z"), vehicles: V43 });
  check(d.push && d.cls.key === "B23|spin_prime|5 Dec", `R4 spin prime alerts after the same booster's static fire (not consumed) (${d.reason})`);
  d = pp.decide({ ...sp, url: "https://x.com/NASASpaceflight/status/2" }, [b33, sent(sp.body, sp.at, { key: "B23|spin_prime|5 Dec" })], { now: Date.parse("2026-12-05T10:30Z"), vehicles: V43 });
  check(!d.push && d.reason === "duplicate B23|spin_prime|5 Dec", `R4 spin prime alerts ONCE: second source → duplicate (${d.reason})`);
  d = pp.decide({ ...b33, title: "t", verdict: undefined, at: "2026-12-05T11:00Z" }, [sent(sp.body, sp.at, { key: "B23|spin_prime|5 Dec" })], { now: Date.parse("2026-12-05T11:10Z"), vehicles: V43 });
  check(d.push && d.cls.key === "B23|static_fire|5 Dec|booster", "R4 a spin prime does not consume the booster's static-fire alert");
  st = gate.staleCheck({ body: "Booster 23 completed a spin prime.", at: "2026-12-06T10:00Z" }, [sent(sp.body, sp.at, { key: "B23|spin_prime|5 Dec" })], { vehicles: V43 });
  check(st.stale, "R4 consumer check — push-gate staleCheck: a later-day repeat of an alerted spin prime is stale (one alert)");
  g = await gate.evaluate(sp, { history: [b33], state: { pending: [] }, now: Date.parse("2026-12-05T10:05Z"), vehicles: V43 });
  check(g.action === "send" && /first-of-a-kind milestone B23\|spin_prime/.test(g.reason), `R4 consumer check — push-gate first-of-a-kind: spin_prime is its own kind (${g.reason})`);
  const gw = guards.evaluate({ ...sp, at: "2026-12-05T10:00Z" }, { history: [sent(sp.body, "2026-12-05T09:55Z", { key: "B23|static_fire|5 Dec|booster", sent_at: "2026-12-05T09:55Z" })], now: Date.parse("2026-12-05T10:05Z"), road: { flight: 16, vehicles: V43 } });
  check(!(gw.rule === "G1" && /same B23\|static_fire/.test(gw.reason || "")), "R4 consumer check — push-guards G1 15-min rule: spin_prime is not 'same B23|static_fire'");
  check(require(path.join(S, "push-tiers.js")).enabled() === false, "tiers stay OFF in this run (push-tiers not consulted; no tier table change)");
  // R5 full duration
  const fdT = "2026-12-10T15:00Z";
  st = gate.staleCheck({ body: "Ship 43 completed a full-duration static fire at Massey's.", at: fdT }, [sent("Ship 43 completed a six-engine static fire at Massey's.", "2026-12-09T23:52Z", { key: "S43|static_fire|9 Dec|multi" })], { vehicles: V43 });
  check(!st.stale, "R5 bare full duration on a new event day is never stale against a previous day's firing (Proof B3)");
  st = gate.staleCheck({ body: "Full duration six-engine static fire with Starship 43", at: "2026-12-06T17:15:49Z" }, [single, sixSent], { vehicles: V43 });
  check(st.stale, "R5 full duration WITH a count next day (SpaceX 6 Dec) is still a stale recap of the alerted six-engine firing");
  d = pp.decide({ title: "t", body: "Ship 43 completed a full-duration single-engine static fire.", at: "2026-12-05T20:00Z" }, [single], { now: Date.parse("2026-12-05T20:10Z"), vehicles: V43 });
  check(!d.push && d.cls.key === "S43|static_fire|5 Dec|single", "R5 full duration with a count uses the count (single-engine → duplicate of single)");
  // Invariant: no key for a firing (alerted or silent) contains |other| — over both frozen replays and every firing text above
  const firingRows = [...s43, ...s42].filter((r) => /static fire|fired|raptors?|full duration/i.test(r.body) && !/potential|propellant/i.test(r.body));
  check(firingRows.length >= 9 && firingRows.every((r) => !/\|other\|/.test(r.key || "")), `INVARIANT: no firing row in the replays carries an |other| key (${firingRows.length} rows)`);
  const firingTexts = ["Ship 42 fired 1 Raptor.", "Ship 42 fired all 6 Raptors.", "Ship 43 fired all six Raptors at Massey's.", "Ship 43 lit its engines at Massey's.", "Ship 43 completed a six-engine firing.", "Booster 23 completed a spin prime test.", recap.body, "Full duration six-engine static fire with Starship 43", "Ship 43 completed a full duration static fire at the Massey outpost."];
  check(firingTexts.every((t) => !/\|other\|/.test(C(t).key)), "INVARIANT: no firing / spin-prime text classifies to |other|");

  // ---- Follow-up 3 (Scripto 18:16 + 18:19 UK) ----
  // G3: one post, two vehicles → keyed on the static fire's own vehicle; the other vehicle's spin prime is cls.also only (one push per post)
  const V44 = ["B19", "S44"], g3T = "2026-12-23T12:00Z";
  const g3a = "Booster 19 completed a spin prime and Ship 44 completed a six-engine static fire at Massey's.";
  const g3b = "Ship 44 completed a six-engine static fire at Massey's while Booster 19 completed a spin prime.";
  const g3c = "Booster 19 performed a spin prime; Ship 44 then completed a single-engine static fire.";
  let c3 = C(g3a, [], g3T);
  check(c3.milestone && c3.vehicle === "S44" && c3.type === "static_fire" && c3.also && c3.also[0].vehicle === "B19" && c3.also[0].type === "spin_prime", `G3a spin prime first: S44 static_fire, B19 spin prime in cls.also (${c3.key})`);
  check(C(g3b, [], g3T).vehicle === "S44" && C(g3b, [], g3T).type === "static_fire", `G3b static fire first: S44|static_fire (base regression fixed) (${C(g3b, [], g3T).key})`);
  check(C(g3c, [], g3T).vehicle === "S44" && C(g3c, [], g3T).type === "static_fire", "G3c semicolon: S44|static_fire");
  check(C(g3a, V44, g3T).vehicle === "S44" && C(g3a, V44, g3T).type === "static_fire", "G3f both tracked: still S44|static_fire");
  check(C("Booster 23 completed a spin prime static fire test.").type === "spin_prime" && !C("Booster 23 completed a spin prime static fire test.").also, "G3 same vehicle stays a spin prime (R4 unchanged)");
  check(C("Booster 19 completed a spin prime ahead of Ship 44's static fire.", [], g3T).type === "spin_prime", "G3 a hedged other-vehicle static fire does not take over the spin prime");
  d = pp.decide({ title: "t", body: g3a, at: g3T }, [sent("Booster 19 completed a spin prime test.", "2026-12-23T09:00Z", { key: "B19|spin_prime|23 Dec" })], { now: Date.parse("2026-12-23T12:10Z"), vehicles: [] });
  check(d.push && d.cls.key === "S44|static_fire|23 Dec|multi", `G3d an earlier standalone B19 spin prime never silences S44's firing (${d.reason})`);
  d = pp.decide({ title: "t", body: "Booster 19 completed a spin prime test.", at: "2026-12-23T15:00Z" }, [sent(g3a, g3T, { key: "S44|static_fire|23 Dec|multi" })], { now: Date.parse("2026-12-23T15:10Z"), vehicles: [] });
  check(d.push && d.cls.key === "B19|spin_prime|23 Dec", `G3e the combined post does not consume a later standalone B19 spin prime (${d.reason})`);
  d = pp.decide({ title: "t", body: g3a, at: g3T }, [sent("Ship 44 completed a single-engine static fire at Massey's.", "2026-12-23T08:00Z", { key: "S44|static_fire|23 Dec|single" })], { now: Date.parse("2026-12-23T12:10Z"), vehicles: [] });
  check(d.push && d.cls.key === "S44|static_fire|23 Dec|multi", `G3g after S44 single, the combined post's six-engine firing alerts as multi (${d.reason})`);
  // Scrubs / stand-downs / planned / NET / called off: never a firing key, never launch_date; existing minor key (|other| etc.) unchanged
  const newsTexts = ["Ship 43 static fire scrubbed for today.", "SpaceX is standing down from today's static fire of Ship 43.", "Ship 43 static fire planned for tomorrow.", "Ship 43 static fire NET Thursday.", "Today's static fire of Ship 43 was called off.", "Booster 23 static fire attempt scrubbed due to a ground-side issue.", "Today's static fire attempt was scrubbed.", "Ship 43 static fire NET 20 Dec.", "Propellant loading started ahead of Ship 43's potential static fire test."];
  for (const t of newsTexts) { const c = C(t); check(!c.milestone && !/static_fire|spin_prime|launch_date/.test(c.key), `NEWS "${t}" → ${c.key} (minor, no firing / launch_date key)`); }
  check(C("Ship 43 static fire scrubbed for today.").key === "S43|other|5 Dec", "NEWS keeps the existing minor key vehicle|other|day (Scripto 18:19: no new key)");
  check(C("Ship 43 completed a static fire after an earlier abort.").type === "static_fire", "SCRUB negative: 'completed a static fire after an earlier abort' is still a firing");
  check(C("Flight 16 now targeting launch 20 Dec after the Ship 43 static fire scrub.").type === "launch_date", "SCRUB negative: a real launch-date post that mentions a scrub keeps launch_date");
  d = pp.decide({ title: "t", body: "Ship 43 completed a six-engine static fire at Massey's.", at: "2026-12-20T15:00Z" }, [sent("Ship 43 static fire scrubbed for today.", "2026-12-20T09:00Z", { key: "S43|other|20 Dec" })], { now: Date.parse("2026-12-20T15:10Z"), vehicles: V43 });
  check(d.push && d.cls.key === "S43|static_fire|20 Dec|multi", `NEWS a morning scrub never uses up the afternoon firing (${d.reason})`);
  st = gate.staleCheck({ body: "Ship 43 completed a six-engine static fire at Massey's.", at: "2026-12-22T15:00Z" }, [sent("Ship 43 static fire planned for tomorrow.", "2026-12-21T15:00Z", { key: "S43|other|21 Dec" })], { vehicles: V43 });
  check(!st.stale, "NEWS a 'planned' post the day before never makes the real firing stale");
  // INVARIANT (scoped per 18:19): actual firings never |other|; static-fire wording (firing or not) never launch_date
  const sfWording = [...firingTexts, ...newsTexts, g3a, g3b, g3c, "Ship 43 completed a six-engine static fire at Massey's."];
  check(sfWording.every((t) => !/launch_date/.test(C(t).key)), `INVARIANT: no static-fire wording classifies to launch_date (${sfWording.length} texts)`);
  check([...firingTexts, g3a, g3b, g3c].every((t) => !/\|other\|/.test(C(t, [], g3T).key)), "INVARIANT: no actual firing (incl. G3 posts) classifies to |other| (non-firing news may)");

  // ---- Tusk HOLD fixes (Scripto 18:21 UK), on a FROZEN copy of live main 2028a38 rows (never live data) ----
  const LH = JSON.parse(require("fs").readFileSync(path.join(__dirname, "fixtures", "static-fire-dedupe", "live-history-2028a38.json"), "utf8"));
  const liveRows = LH.rows.map(({ row, ...r }) => r), s43Live = LH.rows.filter((r) => r.row >= 316).map(({ row, ...r }) => r);
  check(s43Live.length === 13 && /^silent: duplicate/.test(s43Live.find((r) => /six-engine static fire of Ship 43/.test(r.body)).verdict), "LIVE fixture: the real 16:15 six-engine row is 'silent: duplicate' (live-history shape)");
  const run = async (body, at, hist, V, flight) => { const now0 = Date.parse(at) + 15 * 60000; let now = now0, g = await gate.evaluate({ title: "🚀 Starship", body, at, url: "https://x.com/SpaceX/status/1", source_text: body, author: "SpaceX" }, { history: hist, state: { pending: [] }, now, seenPosts: [], vehicles: V, flight }), h = 0;
    while (g.action === "hold" && h < 3) { h++; now += 15 * 60000; g = await gate.evaluate({ title: "🚀 Starship", body, at, url: "https://x.com/SpaceX/status/1", source_text: body, author: "SpaceX" }, { history: hist, state: { pending: [] }, now, seenPosts: [], vehicles: V, flight }); }
    if (g.action !== "send") return { push: false, reason: `stale — ${g.reason}` }; const dd = pp.decide(g.n, hist, { now, vehicles: V, big: !!g.big, flight }); return { push: dd.push, reason: dd.reason, key: dd.cls.key }; };
  const spxRecap = "Full duration six-engine static fire with Starship 43";
  for (const day of ["2026-12-06T17:15:49Z", "2026-12-07T10:00:00Z", "2026-12-08T10:00:00Z"]) { const o = await run(spxRecap, day, s43Live, V43, 16); check(!o.push && /stale/.test(o.reason), `E3b LIVE: SpaceX recap ${day.slice(0, 10)} is stale against the silent-duplicate 5 Dec six-engine row (${o.reason})`); }
  let o = await run("Ship 43 completed another six-engine static fire at Massey's.", "2026-12-07T10:00:00Z", s43Live, V43, 16);
  check(o.push && o.key === "S43|static_fire|7 Dec|multi", `E3b LIVE: 'another six-engine' on 7 Dec still alerts (${o.key} ${o.reason})`);
  const r28 = LH.rows.find((r) => r.row === 28), s42Hist = LH.rows.filter((r) => r.row < 28).map(({ row, ...r }) => r);
  st = gate.staleCheck({ body: r28.body, at: r28.at }, s42Hist, { vehicles: V42 });
  check(!st.stale, "E3b LIVE: the real S42 28 Oct alert is NOT stale (dedupe_only back-fill row 25 is not counted; row 26 silent dup '…both static fires' does not cover it)");
  st = gate.staleCheck({ body: spxRecap, at: "2026-12-06T17:15:49Z" }, s43Live.map((r) => (/six-engine static fire of Ship 43/.test(r.body) ? { ...r, dedupe_only: true } : r)), { vehicles: V43 });
  check(!st.stale, `E3b: the same 16:15 row marked dedupe_only is NOT counted (only a plain 'silent: duplicate' row is) (${st.reason || "not stale"})`);
  st = gate.staleCheck({ body: "Ship 43 rolled to Massey's for static fire.", at: "2026-12-06T10:00Z" }, s43Live, { vehicles: V43 });
  check(!st.cls.milestone || st.cls.type !== "static_fire", "E3b scope: only static_fire candidates read silent-duplicate rows (a rollout/minor is unaffected)");
  // Test tanks: "Starship 43.1" is TA:S43.1, never an alert (base was silent; 26fdb90 regressed to starship|static_fire)
  const ta = C("Starship 43.1 completed a full duration static fire", V43, "2026-12-07T12:00Z");
  check(!ta.milestone && /^TA:S43\.1\|/.test(ta.key), `TEST TANK: 'Starship 43.1 … full duration static fire' is a feed-only test article, never a milestone (${ta.key})`);
  o = await run("Starship 43.1 completed a full duration static fire", "2026-12-07T12:00:00Z", s43Live, V43, 16);
  check(!o.push, `TEST TANK LIVE: 'Starship 43.1' never alerts (${o.reason})`);
  check(C("Ship 43.1 completed a static fire").milestone === false && C("S43.1 completed a static fire").milestone === false, "TEST TANK: Ship 43.1 / S43.1 still never milestones");
  check(C("Full duration six-engine static fire with Starship 43", V43, "2026-12-06T17:15Z").vehicle === "S43", "Starship 43 (undotted) is still S43 in push-policy");
  // x-first: "Starship NN" = SNN in the same-sentence guard (x-first.js), dotted test tanks excluded
  const xf = require(path.join(S, "x-first.js"));
  const xv = { kind: "road", stage: "static", event: "static_fire", hardware: "S43", phase: "completed", status: "done", text: "Ship 43 completed a full duration six-engine static fire." };
  const xg = (text) => xf.guardPost(LH.road, { post_id: "2129625872361525345", author: "SpaceX", text, created_at: "2026-12-06T17:15:49Z" }, xv);
  check(!/not in the same sentence/.test(xg(spxRecap).skip || ""), `X-FIRST: SpaceX 'static fire with Starship 43' is no longer skipped as 'not in the same sentence' (${xg(spxRecap).skip || "no skip"})`);
  check(/not in the same sentence/.test(xg("Full duration static fire with Starship 43.1").skip || ""), "X-FIRST: dotted 'Starship 43.1' is NOT read as S43 (test tank)");
  check(!xg("Full duration six-engine static fire with Ship 43").skip, "X-FIRST: 'Ship 43' unchanged");
  // Future wording is not a firing (Proof v4 case wanted by Scripto)
  for (const t of ["Ship 43 will conduct a six-engine static fire tomorrow.", "Ship 43 is set to perform its first static fire tonight.", "SpaceX plans to conduct a static fire of Ship 43 on Thursday."]) { const c = C(t); check(!c.milestone && !/static_fire|spin_prime|launch_date/.test(c.key), `FUTURE "${t}" → ${c.key} (not a firing)`); }
  check(C("Booster 19 completed a spin prime and Ship 44 will conduct a static fire tomorrow.", [], g3T).type === "spin_prime", "FUTURE: a planned other-vehicle static fire does not take over a completed spin prime (G3 split skips future clauses)");
  check(C("Ship 43 completed a static fire and will roll back to the Megabay tomorrow.").type === "static_fire", "FUTURE negative: 'completed … and will roll back tomorrow' is still a firing");

  // Tusk 5h: verb-second firing language is a firing, never |other|; flight-context negatives unchanged
  d = pp.decide({ title: "t", body: "All six Raptors fired on Ship 42 at Massey's.", at: "2026-12-07T12:00Z" }, [sent("Ship 42 completed a single-engine static fire.", "2026-12-07T08:00Z", { key: "S42|static_fire|7 Dec|single" })], { now: Date.parse("2026-12-07T12:10Z"), vehicles: V42 });
  check(d.push && d.cls.key === "S42|static_fire|7 Dec|multi", `R1 verb-second: 'All six Raptors fired on Ship 42' after a single alert → S42 multi alert (${d.cls.key})`);
  check(["Booster 23 ignited 13 engines during boostback.", "All 33 engines ignited at liftoff on Flight 16.", "Ship 43 fired its Raptors during the deorbit burn."].every((t) => C(t).type !== "static_fire"), "R1 verb-second negatives: boostback / liftoff / deorbit burn are never static fires");

  // Scripto 18:38 UK: 'for a static fire' after a past-tense firing verb is a purpose phrase, not a hedge (Proof V2b)
  check(C("Six Raptors lit on Ship 43 for a static fire", V43, "2026-12-11T12:00Z").key === "S43|static_fire|11 Dec", `V2b: 'Six Raptors lit on Ship 43 for a static fire' is S43|static_fire (${C("Six Raptors lit on Ship 43 for a static fire", V43, "2026-12-11T12:00Z").key})`);
  d = pp.decide({ title: "t", body: "Six Raptors lit on Ship 43 for a static fire", at: "2026-12-11T12:00Z" }, [], { now: Date.parse("2026-12-11T12:10Z"), vehicles: V43 });
  check(d.push && d.cls.key === "S43|static_fire|11 Dec|multi", `V2b decide: alerts as multi (${d.cls.key})`);
  check(C("Six engines were lit on Ship 43 for a static fire").type === "static_fire", "V2b verb-second 'were lit … for a static fire' is a firing");
  check(C("Ship 43 lit its engines for a static fire").type === "static_fire", "V2b 'lit its engines for a static fire' is a firing");
  check(["Ship 43 is preparing for a static fire", "All six Raptors will fire tomorrow", "Propellant loading started ahead of Ship 43's potential static fire test."].every((t) => !C(t).milestone && !/static_fire|spin_prime|launch_date/.test(C(t).key)), "V6: 'preparing for a static fire' / 'will fire tomorrow' / hedged potential stay minor (no completed firing verb)");
  check(C("All six Raptors fired at liftoff").type !== "static_fire", "V5: 'fired at liftoff' is still not a static fire");

  // Scripto 18:48 UK: standalone doubt markers are never a firing; reports / reportedly alone are attribution
  const doubtTexts = [
    "Reports Raptors fired for a static fire, not confirmed",
    "Raptors may have fired for a static fire, unconfirmed",
    "Ship 43 completed a static fire, not confirmed",
    "Unconfirmed: Ship 43 completed a static fire",
    "Rumour of Raptors fired for a static fire of Ship 43",
    "Ship 43 appears to have completed a static fire",
    "Reportedly Ship 43 fired, not confirmed",
  ];
  for (const t of doubtTexts) { const c = C(t, V43, "2026-12-15T12:00Z"); check(!c.milestone && !/static_fire|spin_prime|launch_date/.test(c.key), `DOUBT "${t}" → ${c.key} (existing minor, never a firing)`); }
  check(C("Reports Raptors fired for a static fire, not confirmed", V43, "2026-12-15T12:00Z").key === "starship|other|15 Dec", "H5: 'Reports Raptors fired … not confirmed' stays starship|other");
  check(C("Reportedly Ship 43 fired, not confirmed", V43, "2026-12-15T12:00Z").key === "S43|other|15 Dec", "ATTRIBUTION+DOUBT: 'Reportedly Ship 43 fired, not confirmed' is S43|other");
  d = pp.decide({ title: "t", body: "NSF reports Ship 43 completed a six-engine static fire", at: "2026-12-15T12:00Z" }, [], { now: Date.parse("2026-12-15T12:10Z"), vehicles: V43 });
  check(d.push && d.cls.key === "S43|static_fire|15 Dec|multi", `ATTRIBUTION: 'NSF reports Ship 43 completed a six-engine static fire' alerts as multi (${d.cls.key})`);
  check(C("Ship 44's six Raptors fired for a static fire this afternoon", ["B19", "S44"], "2026-12-17T12:00Z").key === "S44|static_fire|17 Dec", "H8 unchanged: purpose phrase after a completed firing is still S44|static_fire");
  check(C("Booster 19 ignited 33 Raptors for a static fire", ["B19", "S44"], "2026-12-17T12:00Z").key === "B19|static_fire|17 Dec", "H9 unchanged: B19 ignited 33 Raptors for a static fire");
  check(C("Six Raptors lit on Ship 43 for a static fire", V43, "2026-12-11T12:00Z").key === "S43|static_fire|11 Dec", "V2b unchanged: purpose phrase still a firing");
  check(C("Full duration six-engine static fire with Starship 43", V43, "2026-12-06T17:15:49Z").vehicle === "S43" && C("Full duration six-engine static fire with Starship 43", V43, "2026-12-06T17:15:49Z").type === "static_fire", "Starship 43 still maps to S43 and is a static fire when S43 is tracked");
  // Rule 2 (generic 'starship' is never static_fire) was NOT applied: it would change accepted live rows (see REPORT). This in-progress card stays as logged.
  check(C("Static fires: In progress (4 Dec)", V43, "2026-12-04T21:10:28Z").key === "starship|static_fire|4 Dec", "rule 2 not applied: 'Static fires: In progress' keeps the accepted starship|static_fire key");

  console.log(`\n${pass} passed, ${fail} failed (offline — nothing fetched, sent or written)`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
