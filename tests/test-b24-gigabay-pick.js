// 6 Dec: Booster 24 "headed to the Gigabay" card photo = Bernardo's pick, the FIRST photo of SpaceX's 5 Dec post
// (media order from the X API: HYyYBBoXMAE55x9, HYyYC_KXMAATQz0, HYyYEmcXQAEbjnJ). Pinned in road-media.json and on the
// fleet event; no flat bars, 16:9, credited SpaceX; the photo_pick for this card is resolved.  node tests/test-b24-gigabay-pick.js
const fs = require("fs"), path = require("path"); const ROOT = path.join(__dirname, "..");
let fails = 0; const ok = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fails++; };
const J = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), "utf8"));
const pick = (J("road-media.json").picks || []).find((p) => p.fleet_event === "fv-52dc536405");
ok(pick && pick.image === "images/b24-gigabay-spacex.jpg" && pick.keep_image && pick.picked_by === "Bernardo" && pick.author === "SpaceX" && pick.post_id === "2129243969599254697", "road-media.json pins B24's Gigabay photo (SpaceX post 2129243969599254697, Bernardo's pick, locked)");
let ev = null; (function w(o) { if (o && typeof o === "object") { if (o.id === "fv-52dc536405") ev = o; Object.values(o).forEach(w); } })(J("data/vehicles.json"));
const mo = ev && ev.media_override;
ok(mo && mo.image === pick.image && mo.keep_image && mo.picked_by === "Bernardo" && /\bBernardo\b/.test(mo.note) && mo.author === "SpaceX" && !ev.photo_gate, "the B24 Gigabay fleet event carries the same locked pick, with no photo_gate");
ok(!J("data/needs-review.json").items.some((i) => i.type === "photo_pick" && i.card_id === "fv-52dc536405"), "its photo_pick is resolved");
const buf = fs.readFileSync(path.join(ROOT, pick.image)); let w = 0, h = 0;
for (let i = 2; i < buf.length;) { if (buf[i] !== 0xff) { i++; continue; } const m = buf[i + 1]; if (m >= 0xc0 && m <= 0xc2) { h = buf.readUInt16BE(i + 5); w = buf.readUInt16BE(i + 7); break; } i += 2 + buf.readUInt16BE(i + 2); }
ok(w === 1280 && h === 720 && buf.length < 400e3, `photo is 16:9 and web-sized (${w}x${h}, ${Math.round(buf.length / 1024)} KB)`);
const F = require("./../scripts/photo-fill.js"); const o = F.barsOfFile(path.join(ROOT, pick.image));
ok(!o || !o.bars.length, "no flat-colour bars");
console.log(fails ? "FAILED" : "all passed"); process.exit(fails ? 1 : 0);
