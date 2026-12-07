/* Flight Log "Road to Flight N" boxes (the app's Flight Log card; the Road to Flight social page keeps everything).
   General rule, every flight, ships and boosters alike:
   - Cryo tests, Raptor engines, Static fires show ONLY completed milestones. Moves, rollouts, prep, frost and other
     details, forecasts and duplicates stay on the Road to Flight page.
   - Each box has one sub-card per vehicle (Ship N first, then Booster N). A card's top line is its latest step;
     the rest sit behind "Earlier updates", newest first. Each line: day ("9 Oct", or a range "3–4 Sep") plus a
     24h UK time only when one is sourced, then the text.
   - Raptor engines: "<Vehicle> ready with all 6 / 33 Raptors", dated the day the vehicle headed to its static fire
     (the inferred rule), no time; no removals, reinstall reports or arrivals.
   - Pad activity is not milestone-filtered: per-vehicle cards plus a "Launch pad" card, only for the flight's own
     pad (road.pad), no transport moves. In progress until the wet dress rehearsal is done; then Done, WDR headline.
   - FAA licence: the headline is always the official status ("<today> No Flight N licence yet" until issued);
     creators' / news posts about the licence go in Earlier updates. Issued → headline with its date, box Done.
   - Launch date: headline "<today> No official Flight N date yet" until SpaceX or the FAA sets one
     (road.official_date); reports and predictions go in Earlier updates. Official → headline, box Done.
   Agreed lines can be pinned in road.flightlog_pins {flight, as_of, boxes: {id: {cards: [{vehicle, lines}]}}}:
   the classifier never changes them; anything newer than as_of is still added automatically on top.
   Node: require("./flightlog.js"). Browser: <script src="scripts/flightlog.js"> after cleanup.js → window.RoadFlightLog. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./cleanup.js"));
  else root.RoadFlightLog = factory(root.RoadCleanup);
})(typeof self !== "undefined" ? self : this, function (C) {
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const PAD_TEST_DONE = /\b(?:complet\w*|conduct\w*|perform\w*|finish\w*)\b.*\b(?:test\w*|wet dress|wdr|spin[- ]?prime|cryo|static fire|propellant load\w*)\b|\b(?:test\w*|wet dress|wdr|spin[- ]?prime)\b.*\b(?:complet\w*|done|finished)\b/i;
  const DONE_LABEL = { cryo: "Complete", raptor: "Installed", static: "Complete", pad: "Complete", faa: "Confirmed", date: "Confirmed" }; // finished-status pill per box (same map as app.js ROAD_DONE_LABEL)
  const vName = (v) => (v === "pad" ? "Launch pad" : (v[0] === "S" ? "Ship " : "Booster ") + v.slice(1));
  const txt = (h) => String((h && (h.log_text || h.card_text || h.text)) || "").replace(/^\d{1,2}(?:[–-]\d{1,2})? [A-Z][a-z]{2}:\s*/, "").trim();
  // F (6 Dec, Tusk yes): Flight Log lines use the same plain-words rule as Road cards, display only (stored text untouched).
  // Applied at output, after status/pill logic, so jargon rewrites never change a pill or a Complete/In progress state.
  function roadRules() { return (typeof globalThis !== "undefined" && globalThis.RoadRules) || (typeof require === "function" ? require("./road-rules.js") : null); }
  function plainLine(t, day) { const RR = roadRules(); return RR && RR.plainWordsLog ? RR.plainWordsLog(t, { date: day }) : RR && RR.plainWords ? RR.plainWords(t, { date: day }) : t; } // 6 Dec fix-forward 5: the Flight Log also gets the past-flight swaps (NSF, production site, deluge …)
  function plainBox(box) {
    if (!box) return box;
    return { ...box, cards: (box.cards || []).map((c) => ({ ...c, lines: (c.lines || []).map((l) => (l && l.text ? { ...l, text: plainLine(l.text, l.day) } : l)) })) };
  }
  const hw = (h) => { const m = String((h.milestone && h.milestone.hardware) || h.hardware || "").match(/^\s*(?:Ship\s*|S)(\d+)|^\s*(?:Booster\s*|B)(\d+)/i); return m ? (m[1] ? "S" + m[1] : "B" + m[2]) : null; };
  const dayOf = (h) => String(h.log_date || (String(h.date || "").match(/^(\d{1,2}(?: [A-Z][a-z]{2})?\s*[–-]\s*)?\d{1,2} [A-Z][a-z]{2}/) || [""])[0]).replace(/\s*[-–]\s*/g, "–");
  const ukDay = (iso) => { const d = new Date(iso); if (!Number.isFinite(d.getTime())) return ""; const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "numeric", timeZone: "Europe/London" }).formatToParts(d).map((x) => [x.type, x.value])); return `${Number(p.day)} ${MON[p.month - 1]}`; };
  const ukTime = (iso) => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? d.toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" }) : ""; };
  const sortKey = (l) => Date.parse(l.at || "") || C.dayNum({ log_date: String(l.day || "").split("–").pop(), at: l.at }) + (l.time ? Number(l.time.slice(0, 2)) * 36e5 + Number(l.time.slice(3)) * 6e4 : 0);
  const newestFirst = (a) => a.slice().sort((x, y) => sortKey(y) - sortKey(x));
  const TRANSPORT = /^(?:Ship|Booster) \d+ (?:rolled|rolls|left|leaves|arriv\w*|returned|returns|moved|heads?|headed|was lowered|lowered|is in Megabay|back at|lifted onto (?:a |the )?transport)/i;
  const FORECAST = /\b(could|may|might|expected|likely|plans? to|reportedly|waiting)\b|no test confirmed/i;
  const ENGINE_EVENT = { cryo: /\bcryo|proof test/i, static: /static[- ]?fire|\bfired\b/i };
  const allLines = (road, id) => {
    const c = (road.categories || []).find((x) => x.id === id), out = [];
    for (const h of (c && c.history) || []) {
      if (!h || h.kind === "check" || h.trust === "unconfirmed" || (Number.isInteger(h.flight) && h.flight !== road.flight)) continue;
      out.push({ h, card: h });
      for (const u of h.updates || []) if (u && u.text && u.trust !== "unconfirmed") out.push({ h: u, card: h, rec: !!u.same_event });
    }
    return out.map(({ h, card, rec }) => ({ ...(rec ? { _rec: true } : {}), text: txt(h), day: dayOf(h) || ukDay(h.at || h.publishedAt), time: h.log_time || "", at: h.at || h.publishedAt || "", url: h.url || "", hw: hw(h) || hw(card), card }));
  };
  const vehicleOf = (l, vs) => { const n = C.named(l.text).filter((v) => vs.includes(v)); const other = C.named(l.text).filter((v) => !vs.includes(v)); if (other.length && !n.length) return null; return n.length === 1 ? n[0] : !n.length ? l.hw : null; };
  const isDone = (l, sec) => ENGINE_EVENT[sec].test(l.text) && /\b(complet\w*|conduct\w*|perform\w*|finish\w*|fired)\b/i.test(l.text) && !FORECAST.test(l.text) && !/\bboth\b/i.test(l.text);
  // Preview review: "Installed" only when a source says engines are in for that vehicle — not "due to receive" / "ahead of installation".
  const saysEnginesInstalled = (t) => {
    const s = String(t || "");
    if (/due to receive|ahead of engine|for engine installation|being reinstalled|headed back for|removed from|will now receive/i.test(s)) return false;
    return /ready with all\s*\d+\s*raptors|raptors were all in|all (?:six|6|33) raptors\b[\s\S]*\b(?:in|installed)|engines are installed|installed (?:all )?(?:its |the )?(?:six |6 |33 )?raptors/i.test(s);
  };
  function collapse(lines) { // one completion per day per engine count (several posts about the same test)
    const out = [];
    for (const l of lines) {
      // 6 Dec (Tusk VERIFY fix-forward 4): "all six engines" and "6 engine" are the same engine count, so the lead line is not
      // replaced by a recap post of the same firing (the Flight Log static line showed the detank recap, not the six-engine firing)
      const words = l.text.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/gi, (w) => ({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 })[w.toLowerCase()]);
      const k = (words.match(/\b\d+\b(?=[- ](?:engine|Raptor))|\ball \d+\b|\b\d+ Raptors?\b/i) || [""])[0].replace(/\D/g, "");
      const same = out.findIndex((o) => o.day.split("–").pop() === l.day.split("–").pop() && (o._k === k || !o._k || !k));
      // the row itself (the lead event) beats a restatement post folded into it (_rec: a same_event update); then the line that knows its engine count
      if (same < 0) out.push({ ...l, _k: k }); else if ((out[same]._rec && !l._rec) || (!!out[same]._rec === !!l._rec && !out[same]._k && k)) out[same] = { ...l, _k: k };
    }
    return out.map(({ _k, ...l }) => l);
  }
  function dedupe(lines) { const seen = new Set(); return lines.filter((l) => { const k = l.day.split("–").pop() + "|" + l.text.toLowerCase().slice(0, 40); if (seen.has(k)) return false; seen.add(k); return true; }); }
  function vehicles(road) { return [...(road.vehicles || [])].map((v) => String(v).toUpperCase()).sort((a, b) => (a[0] === b[0] ? Number(a.slice(1)) - Number(b.slice(1)) : a[0] === "S" ? -1 : 1)); }
  // Automatic lines per box (used for any flight, and on top of pins for anything newer than the pin's as_of).
  function autoCards(road, id) {
    const vs = vehicles(road);
    const by = Object.fromEntries([...vs, "pad"].map((v) => [v, []]));
    if (id === "cryo" || id === "static") {
      for (const l of allLines(road, id)) { const v = vehicleOf(l, vs); if (v && by[v] && isDone(l, id)) by[v].push(l); }
    } else if (id === "raptor") {
      if (road.review) {
        // Preview review: only lines actually filed under Raptor engines — never invent "ready with all N".
        for (const l of allLines(road, id)) { const v = vehicleOf(l, vs); if (v && by[v]) by[v].push(l); }
        // 6 Dec (Tusk fix-forward 5): a vehicle whose Raptor pill reads "From <date>" (engine installation under way since that date,
        // e.g. B23 back at Mega Bay on 30 Oct after its second cryo visit) does not show an older return line dated 18 Oct: the
        // Flight Log line carries the pill's own date, so the box, the Road card and the log agree. Real data only (the pill's date).
        for (const v of vs) {
          const pill = ((road.review && road.review.pills) || []).find((p) => p && p.box === "raptor" && p.vehicleId === v && /^From\s/.test(p.label || "") && p.at && Number.isFinite(Date.parse(p.at)));
          if (!pill || !by[v]) continue;
          const pillMs = Date.parse(pill.at), old = (l) => sortKey(l) < pillMs && /\b(?:returned|rolled back|back at|Mega ?Bay|production site)\b/i.test(l.text);
          if (!by[v].some(old)) continue;
          by[v] = by[v].filter((l) => !old(l));
          by[v].push({ text: `${vName(v)} began engine installation.`, /* 7 Dec: a full sentence (was the fragment 'engine installation under way.'); the line's own day is the pill's date */ day: ukDay(pill.at), time: "", at: pill.at, url: pill.url || "", hw: v, card: null });
        }
      } else {
        for (const v of vs) {
          const inf = road.inferred && road.inferred[v] && road.inferred[v].raptor;
          const sf = allLines(road, "static").filter((l) => vehicleOf(l, vs) === v && /roll(?:s|ed)? (?:out )?to|heads? to|headed to|rolled out/i.test(l.text)).sort((a, b) => sortKey(a) - sortKey(b))[0];
          const day = sf ? sf.day.split("–").pop() : inf && inf.date;
          if (day) by[v].push({ day, time: "", text: `${vName(v)} ready with all ${v[0] === "S" ? 6 : 33} Raptors.`, at: sf ? sf.at : "" });
        }
      }
    } else if (id === "pad") {
      const pad = String(road.pad || "Pad 2");
      for (const l of allLines(road, "pad")) {
        const pads = (l.text.match(/\bPad[- ]?\d\b/gi) || []).map((p) => p.replace(/[- ]/, " "));
        if (pads.some((p) => p.toLowerCase() !== pad.toLowerCase())) continue; // another pad
        if (TRANSPORT.test(l.text) || FORECAST.test(l.text)) continue;
        const named = C.named(l.text);
        const v = named.length ? vehicleOf(l, vs) : "pad";
        if (v && by[v]) by[v].push(l);
      }
    } else if (id === "faa" || id === "date") {
      for (const l of allLines(road, id)) if (id !== "faa" || new RegExp(`Flight ${road.flight}\\b`).test(l.text)) by.pad.push(l);
    }
    return by;
  }
  // A pinned line with { event: "<milestone key>" } is read from that card's event_record (one record for every view:
  // Road to Flight card, Flight Log box, Earlier updates) — same day, time, text and link.
  function eventRecord(road, key) {
    for (const c of road.categories || []) for (const h of c.history || []) if (h && h.event_record && h.milestone && h.milestone.key === key) return h.event_record;
    return null;
  }
  function fromRecord(road, l) {
    const r = l && l.event && eventRecord(road, l.event);
    return r ? { ...l, day: ukDay(r.at), time: ukTime(r.at), text: r.text, at: r.at, url: r.url } : l;
  }
  // liftoff time of the Road's own flight: road.launched (written by check-road) or the app's Flight Log (globalThis.ST_LAUNCH)
  function launchOf(road) {
    const n = road && road.flight, l = road && road.launched;
    const at = l && Number(l.flight) === Number(n) && l.at ? l.at : typeof globalThis !== "undefined" && typeof globalThis.ST_LAUNCH === "function" ? globalThis.ST_LAUNCH(n) : null;
    return at && Number.isFinite(Date.parse(at)) ? at : null;
  }
  // last NET named in road.json's Launch date line for flight n (app display only, while the hero lookup is pending); "" if none
function lastKnownNet(road, n) {
  const c = ((road && road.categories) || []).find((x) => x.id === "date") || {};
  for (const s of [c.log_latest, c.latest]) {
    const m = /\bNET (\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec))[a-z]*\b/.exec(String(s || "")), f = /\bFlight (\d+)\b/.exec(String(s || ""));
    if (m && (!f || Number(f[1]) === Number(n))) return `NET ${m[1]}`;
  }
  return "";
}
function boxes(road, today = ukDay(new Date(typeof globalThis !== "undefined" && typeof globalThis.ST_NOW === "function" ? globalThis.ST_NOW() : Date.now()).toISOString()), opts = {}) { // ST_NOW: the app clock
    // opts.net: { n, date } = the hero's Launch Library NET (app only, display only); opts.pending: that lookup hasn't answered yet. Never stored, never pushed: the checkers call boxes(road) without it.
    if (!road || !Array.isArray(road.categories)) return {};
    const vs = vehicles(road), n = road.flight;
    const pins = road.flightlog_pins && Number(road.flightlog_pins.flight) === Number(n) ? road.flightlog_pins : null;
    const asOf = pins && Date.parse(pins.as_of || "") || 0;
    const out = {};
    for (const c of road.categories) {
      const id = c.id, auto = autoCards(road, id), pinned = pins && pins.boxes && pins.boxes[id];
      const cardLines = (v) => {
        const p = pinned ? ((pinned.cards || []).find((k) => k.vehicle === v) || { lines: [] }).lines.map((l) => fromRecord(road, l)) : null;
        const extra = (auto[v] || []).filter((l) => !p || sortKey(l) > asOf + 86400000);
        const all = dedupe(newestFirst([...(p || []), ...extra]));
        return (id === "cryo" || id === "static" ? collapse(all) : all).map(({ _rec, ...l }) => l);
      };
      let cards, status, statusText, latest;
      if (id === "faa" || id === "date") {
        const lic = road.milestones && road.milestones.flight && road.milestones.flight.licence;
        const off = id === "faa" ? (lic && lic.dates && lic.dates.length ? { at: lic.dates[lic.dates.length - 1], text: `FAA licence issued for Flight ${n}.`, url: (lic.src || [])[0] } : null) : road.official_date || null;
        const head = off ? { day: off.day || ukDay(off.at), time: off.time || (off.at && /T\d/.test(off.at) ? ukTime(off.at) : ""), text: off.text || `Flight ${n} is set for ${off.day || ukDay(off.at)}.`, url: off.url || "" }
          : { day: today, time: "", text: id === "faa" ? `No Flight ${n} licence yet.` : `No official Flight ${n} date yet.` };
        cards = [{ vehicle: id, name: id === "faa" ? "FAA licence" : "Launch date", lines: [head, ...cardLines("pad")] }];
        // three states: ○ none / ◐ progress / ● done. FAA: Not yet / Confirmed (no half). Launch date: Not confirmed /
        // Estimated (an unofficial NET date exists: road.predicted) / Confirmed (SpaceX's official date)
        const est = id === "date" && !off && road.predicted && road.predicted.net;
        status = off ? "done" : est ? "progress" : "none"; statusText = off ? DONE_LABEL[id] : est ? "Estimated" : id === "faa" ? "Not yet" : "Not confirmed"; latest = est ? `Estimated NET ${ukDay(road.predicted.net + "T12:00:00Z")}.` : head.text;
        // 9 Nov: no official date yet but the hero shows a Launch Library NET → the box headline is just "NET 13 Nov" (same day as the hero; no source,
        // no "Estimated", no prediction label). Display only: the line, pill and stored data are unchanged, so nothing new is pushed or logged.
        const hn = id === "date" && !off && opts && opts.net && Number(opts.net.n) === Number(n) && Number.isFinite(Date.parse(opts.net.date)) ? opts.net : null;
        if (hn) latest = `NET ${ukDay(hn.date)}`;
        // 9 Nov: while the hero's Launch Library lookup is still pending (fresh load, no cache), never flash "No official Flight N
        // date yet": show the last NET in road.json's own date line for this flight ("Flight 15 NET 13 Nov." → "NET 13 Nov"), else nothing.
        else if (id === "date" && !off && !est && opts && opts.pending) latest = lastKnownNet(road, n);
        const lift = id === "date" ? launchOf(road) : null; // after liftoff the date box is history, not a forecast
        if (lift) { const t = `Flight ${n} launched on ${ukDay(lift)} at ${ukTime(lift)} UK time.`; cards[0].lines[0] = { day: ukDay(lift), time: ukTime(lift), text: t, at: lift, url: "" }; status = "done"; statusText = "Complete"; latest = t; }
      } else {
        const keys = id === "pad" ? [...vs, "pad"] : vs;
        cards = keys.map((v) => ({ vehicle: v, name: vName(v), lines: cardLines(v) })).filter((k) => k.lines.length);
        if (id === "pad") {
          const wdr = road.milestones && road.milestones.flight && road.milestones.flight.wdr;
          // half only once a pad TEST is completed (prep, moves and tower work show in the cards but never move the circle)
          const tested = cards.some((k) => k.lines.some((l) => PAD_TEST_DONE.test(l.text) && !FORECAST.test(l.text)));
          status = wdr ? "done" : tested ? "progress" : "none"; statusText = wdr ? DONE_LABEL[id] : tested ? "In progress" : "Not yet";
          latest = wdr ? `Wet dress rehearsal done.` : tested ? `${road.pad || "Pad"} tests in progress.` : cards.length ? `No ${road.pad || "pad"} tests yet.` : "Nothing reported yet"; // headline matches the "Not yet" pill // short: box heads stay one size
        } else {
          const vehicleDone = (v) => {
            if (id === "raptor" && road.review) {
              const lines = ((cards.find((k) => k.vehicle === v) || {}).lines) || [];
              return lines.some((l) => saysEnginesInstalled(l && l.text));
            }
            return cards.some((k) => k.vehicle === v);
          };
          const done = vs.filter(vehicleDone);
          const hasLines = vs.filter((v) => cards.some((k) => k.vehicle === v));
          status = vs.length && done.length === vs.length ? "done" : hasLines.length ? "progress" : "none";
          statusText = status === "done" ? DONE_LABEL[id] : status === "progress" ? "In progress" : "Not yet";
          const what = { cryo: "cryo tests", raptor: "Raptors installed", static: "static fires" }[id] || c.name;
          latest = (id === "raptor" && road.review && status !== "done")
            ? (hasLines.length ? "Engine installation under way." : "Nothing reported yet")
            : status === "done" ? (vs.length > 1 ? "Both vehicles done." : `${vName(vs[0])} done.`) : done.length ? `${done.map(vName).join(" and ")} done.` : "Nothing reported yet"; void what;
        }
      }
      out[id] = plainBox({ id, status, statusText, latest, cards });
    }
    return out;
  }
  const RULES = `Flight Log boxes (app): Cryo tests, Raptor engines and Static fires show only COMPLETED milestones per vehicle (Ship first, then Booster); moves, rollouts, prep, frost, forecasts and duplicates stay on the Road to Flight page only. Pad activity keeps per-vehicle pad tests plus a Launch pad card for the flight's own pad only, no transport; it is Done when the wet dress rehearsal is done. FAA licence and Launch date headlines are the official status; reports and predictions are Earlier updates.`;
  return { eventRecord, fromRecord, boxes, autoCards, vehicles, RULES, ukDay, ukTime };
});
