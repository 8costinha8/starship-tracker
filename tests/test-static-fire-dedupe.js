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
  check(/^silent: minor other/.test(by(s43, /Propellant loading/).verdict) && /^silent: minor pad_work/.test(by(s43, /deluge/).verdict) && by(s43, /Gigabay/).verdict === "sent" && by(s43, /Gigabay/).key === "B23|other|5 Dec", "S43 window: non-static rows keep 3-segment keys and their policy verdicts (propellant minor silent, deluge minor silent, B23 Gigabay sent)");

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
  check(vv("Booster 23 static fire complete.", "B23") === "booster" && vv("a 33-engine static fire") === "booster" && vv("spin prime and static fire") === "booster", "variant booster: any B## / 33-engine / spin prime");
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
  check(r.variants.join() === "multi" && r.inherited, `full duration inherits the LATEST firing that day, even from a silent row (→ ${r.variants})`);
  r = rs({ body: "Ship 43 completed a full duration static fire.", at: "2026-12-05T18:33Z" }, [sent("Ship 43 completed a six-engine static fire.", "2026-12-04T16:15Z", { key: "S43|static_fire|4 Dec|multi" })]);
  check(r.variants.join() === "any" && !r.inherited, "full duration with no firing that day → 'any' (nothing inherited across days)");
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

  console.log(`\n${pass} passed, ${fail} failed (offline — nothing fetched, sent or written)`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
