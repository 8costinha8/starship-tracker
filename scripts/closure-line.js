/* Fix 8 (8 Dec 2026, Bernardo: "Road closures seems more like a notification only update"): a road closure / road delay tied to a named vehicle is
   notify_only (no card row, no Static round). Its push text is ONE short sentence built from the post's own facts:
   "Road closure tonight 18:00–22:00 UK for Booster 23's roll to Pad 2." Times are converted from CT to UK. No brackets, nothing invented. */
"use strict";
const RR = require("./road-rules.js");
const VEH = /\b(?:(?:Super Heavy\s+)?Booster|Ship|Starship)\s*(\d{2,3})\b|\b([BS])(\d{2,3})\b/i;
const TIME = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|—|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(CT|CST|CDT|UK|UTC|GMT|BST)?/i;
const hm = (h, m, ap) => { h = +h; if (ap) { ap = ap.toLowerCase(); if (ap === "pm" && h < 12) h += 12; if (ap === "am" && h === 12) h = 0; } return { h, m: +(m || 0) }; };
function offsetMin(zone, iso) { // minutes from UTC for an IANA zone at an instant
  const d = new Date(iso), f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(d).reduce((a, p) => (a[p.type] = p.value, a), {});
  return (Date.UTC(+f.year, +f.month - 1, +f.day, +f.hour % 24, +f.minute) - d.getTime()) / 60000;
}
const pad2 = (n) => String(n).padStart(2, "0");
function line(text, atIso) {
  const t = String(text || "");
  if (!RR.isRoadClosureFor(t)) return null;
  const vm = t.match(VEH); const veh = vm ? (vm[1] ? `${/ship|starship/i.test(vm[0]) ? "Ship" : "Booster"} ${vm[1]}` : `${vm[2].toUpperCase() === "S" ? "Ship" : "Booster"} ${vm[3]}`) : null;
  if (!veh) return null;
  const pad = (t.match(/\bpad ?(\d)\b/i) || [])[1];
  const what = pad ? `${veh}'s roll to Pad ${pad}` : /launch (?:site|pad)/i.test(t) ? `${veh}'s roll to the launch site` : veh;
  const tm = t.match(TIME); let when = "";
  if (tm) {
    const a = hm(tm[1], tm[2], tm[3] || (tm[6] && +tm[1] < 12 && +tm[4] <= 12 && hm(tm[4], 0, tm[6]).h > +tm[1] ? tm[6] : "")), b = hm(tm[4], tm[5], tm[6]);
    const zone = String(tm[7] || "CT").toUpperCase(), base = atIso || new Date().toISOString();
    let sh = a.h * 60 + a.m, eh = b.h * 60 + b.m;
    if (/^(CT|CST|CDT)$/.test(zone)) { const d = (offsetMin("Europe/London", base) - offsetMin("America/Chicago", base)); sh += d; eh += d; }
    if (!(sh >= 0 && eh < 24 * 60 && eh > sh)) return `Road closure for ${what}.`;
    const f = (x) => `${pad2(Math.floor(x / 60))}:${pad2(x % 60)}`;
    when = ` ${sh >= 17 * 60 ? "tonight" : "today"} ${f(sh)}–${f(eh)} UK`;
  }
  return `Road closure${when} for ${what}.`;
}
module.exports = { line };
