/* 6 Dec (Bernardo, call via Cypher): Booster 24 activity used a bad image (a dark LabPadre/AVID cam grab with an on-screen
   ticker). A bad picture must be removed (no swap) and must ask Bernardo to pick, with options when there are any.
   Root causes fixed: (1) the banner check missed a dark lower-third on a night frame; (2) an "unknown" pixel probe left the
   event unchecked forever; (3) a removed picture with no other candidate never reached needs-review (no options asked).
   Frozen 160x90 RGB frames (no ffmpeg, no network). Never a push. node tests/test-photo-pick-fallback.js */
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
const S = (f) => require(path.join(__dirname, "..", "scripts", f));
const PG = S("photo-gate.js"), F = S("fleet.js"), PC = S("photo-candidates.js");
let n = 0, fails = 0;
function check(ok, msg) { n++; if (ok) console.log("✅ " + msg); else { fails++; console.log("❌ " + msg); } }
const fx = (f) => fs.readFileSync(path.join(__dirname, "fixtures", "photo-pick", f + ".160x90.rgb"));
const B24 = fx("HYxt9vSWcAAVZJ3"), SPACEX = fx("HYyYBBoXMAE55x9"), RGV = fx("HYvy44kbEAA6fmO");
check(PG.lowerThirdOf(B24, 160, 90) === true, "the B24 5 Dec LabPadre frame has a livestream lower-third");
check(F.bannerOf(B24).banner === true && /lower-third/.test(F.bannerOf(B24).why), "fleet bannerOf flags it (was banner:false before 6 Dec)");
check(PG.lowerThirdOf(SPACEX, 160, 90) === false && F.bannerOf(SPACEX).banner === false, "the SpaceX Gigabay photo is not flagged");
check(PG.lowerThirdOf(RGV, 160, 90) === false, "a frame without a lower-third bar is not flagged by this rule");
check(PG.statsOf(B24, 160, 90).lower_third === true && PG.localCheck({ image: "x.jpg", type: "photo", stats: PG.statsOf(B24, 160, 90) }).ok === false, "photo gate localCheck fails it from pixel stats");
// no-pixel fallback
check(!!PG.streamFrame({ author: "LabPadre", type: "photo", image: "a.jpg", width: 1920, height: 1080 }), "no pixels: a LabPadre 1920x1080 still is a stream frame");
check(PG.streamFrame({ author: "NASASpaceflight", type: "photo", image: "a.jpg", width: 4000, height: 2666 }) === null, "no pixels: an NSF photograph is not");
check(PG.streamFrame({ author: "SpaceX", type: "photo", image: "a.jpg", width: 1920, height: 1080 }) === null, "no pixels: SpaceX is never a webcam account");
const ev = (over = {}) => ({ id: "fv-52dc536405", vehicle: "B24", type: "move", text: "Booster 24 headed to the Gigabay.", src: "@LabPadre",
  image: { type: "photo", url: "https://pbs.twimg.com/media/HYxt9vSWcAAVZJ3.jpg?name=orig", score: 3.1 },
  x_post: { url: "https://x.com/LabPadre/status/2129198027034210571", author: { username: "LabPadre" }, media: [{ type: "photo", url: "https://pbs.twimg.com/media/HYxt9vSWcAAVZJ3.jpg?name=orig", w: 1920, h: 1080 }] },
  candidates: [{ type: "photo", url: "https://pbs.twimg.com/media/HYxt9vSWcAAVZJ3.jpg?name=orig", post_url: "https://x.com/LabPadre/status/2129198027034210571", author: "LabPadre", media: [{ type: "photo", w: 1920, h: 1080 }] }], ...over });
(async () => {
  // 1. pixel probe says lower-third: picture removed, nothing swapped in, a pick is asked even with zero options
  { const reg = { vehicles: { B24: { id: "B24", events: [ev()] } } };
    const r = await F.screenImages(reg, { probe: (u) => F.bannerOf(/HYxt9v/.test(u) ? B24 : SPACEX) });
    const e = reg.vehicles.B24.events[0];
    check(e.image === null && e.x_post === null && e.photo_gate && e.photo_gate.ok === false, "bad picture removed, verdict kept on the event (photo_gate)");
    check(r.swapped === 1 && r.candidates.length === 0, "no automatic swap");
    check(r.picks.length === 1 && r.picks[0].card_id === "fv-52dc536405" && r.picks[0].options.length === 0, "a photo pick is asked for even with no other candidate");
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pick-")), "needs-review.json");
    check(PC.writePicks(f, r.picks, Date.UTC(2026, 11, 6)) === 1 && PC.writePicks(f, r.picks) === 0, "writePicks queues it once (deduped)");
    const it = JSON.parse(fs.readFileSync(f, "utf8")).items[0];
    check(it.type === "photo_pick" && it.removed_image === ev().image.url && Array.isArray(it.options), "needs-review item: type photo_pick, removed_image, options[]"); }
  // 2. with a good alternative candidate it is offered as an option, never swapped in
  { const alt = { type: "photo", url: "https://pbs.twimg.com/media/HYyYBBoXMAE55x9.jpg?name=orig", post_url: "https://x.com/SpaceX/status/2129243969599254697", author: "SpaceX", media: [{ type: "photo", w: 3574, h: 2010 }] };
    const reg = { vehicles: { B24: { id: "B24", events: [ev({ candidates: [...ev().candidates, alt] })] } } };
    const r = await F.screenImages(reg, { probe: (u) => F.bannerOf(/HYxt9v/.test(u) ? B24 : SPACEX) });
    check(r.picks[0].options.length === 1 && r.picks[0].options[0].image_url === alt.url, "the good candidate is an option on the pick");
    check(reg.vehicles.B24.events[0].image === null, "...and is NOT swapped onto the card (Bernardo picks)"); }
  // 3. probe unknown (no ffmpeg on the runner / fetch failed): the no-pixel rule still decides a LabPadre stream still
  { const reg = { vehicles: { B24: { id: "B24", events: [ev()] } } };
    const r = await F.screenImages(reg, { probe: () => null });
    check(r.picks.length === 1 && reg.vehicles.B24.events[0].image === null, "unknown pixels + LabPadre 1920x1080 still: removed and a pick asked (was: unchecked forever)"); }
  { const reg = { vehicles: { B24: { id: "B24", events: [ev({ src: "@SpaceX", x_post: { url: "u", author: { username: "SpaceX" }, media: [] }, candidates: [{ url: ev().image.url, author: "SpaceX" }] })] } } };
    const r = await F.screenImages(reg, { probe: () => null });
    check(r.picks.length === 0 && reg.vehicles.B24.events[0].image && !reg.vehicles.B24.events[0].image_checked, "unknown pixels on a non-webcam photo: left alone, re-checked next run"); }
  // 4. Bernardo's own photo (a manual add / pick) is never gated
  { const reg = { vehicles: { B24: { id: "B24", events: [ev({ image: { ...ev().image, manual: true } })] } } };
    const r = await F.screenImages(reg, { probe: (u) => F.bannerOf(B24) });
    check(r.picks.length === 0 && reg.vehicles.B24.events[0].image && reg.vehicles.B24.events[0].image.manual, "a manual photo is never removed or gated"); }
  console.log(`\n${n - fails}/${n} passed`);
  process.exit(fails ? 1 : 0);
})();
