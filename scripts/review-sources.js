"use strict";
/* Review-source pack for the Flight 16 review layer.
   Loaded from data/review-sources.json (seeded from recorded fixtures).
   The checker appends trusted-account posts/articles it has ALREADY read this
   run (xf.posts, xf.news, RSS/news items in memory). No X or other API calls
   are made here — there is no fetch, no api.x.com, no token use. */
const fs = require("fs");
const path = require("path");

const CAP = 400;
const FLIGHTS_KEPT = 2; // current flight + previous

function reviewWanted(opts = {}, env = process.env) {
  if (opts && opts.review === false) return false;
  const v = String((env && env.REVIEW) || "").trim().toLowerCase();
  if (v === "off" || v === "0" || v === "false" || v === "no") return false;
  return true;
}

function sourcesPath(root) {
  return path.join(root, "data", "review-sources.json");
}

function normalizeUrl(u) {
  if (!u) return "";
  try {
    const x = new URL(String(u));
    let host = x.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "twitter.com" || host === "mobile.twitter.com" || host === "m.twitter.com") host = "x.com";
    const p = x.pathname.replace(/\/+$/, "");
    return `https://${host}${p}`.toLowerCase();
  } catch {
    return String(u).trim().replace(/\/+$/, "").toLowerCase();
  }
}

function load(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    if (Array.isArray(j)) return { sources: j };
    return { ...j, sources: Array.isArray(j.sources) ? j.sources : [] };
  } catch (e) {
    if (e && e.code === "ENOENT") return { sources: [] };
    throw e;
  }
}

function save(file, store) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(store, null, 2) + "\n");
}

function flightOf(s, road) {
  if (Number.isInteger(s.flight) && s.flight > 0) return s.flight;
  const hw = (road && road.hardware_flights) || {};
  const vs = String(s.vehicle || "").split(/[,+\s]+/).map((v) => v.trim().toUpperCase()).filter(Boolean);
  const flights = vs.map((v) => hw[v]).filter((n) => Number.isInteger(n));
  if (flights.length) return Math.max(...flights);
  return null;
}

function publishedMs(s) {
  const iso = s.published_utc || s.at || s.publishedAt || s.published_uk || s.retrieved_at || s.created_at || "";
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

function fromPost(p, meta) {
  const author = (p && p.author && (p.author.username || p.author.name)) || (p && p.src) || "";
  return {
    id: String((p && (p.post_id || p.id)) || ""),
    kind: "x_post",
    handle_or_outlet: String(author).replace(/^@/, ""),
    url: (p && p.url) || "",
    published_utc: (p && (p.created_at || p.at || p.publishedAt)) || "",
    text: (p && (p.text || p.body)) || "",
    tier: (p && p.tier) || "2",
    retrieved_at: meta.nowIso,
    flight: meta.flight
  };
}

function fromItem(it, meta) {
  const url = (it && it.url) || "";
  const isX = /(?:^https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\//i.test(url);
  return {
    id: String((it && (it.id || (it.key && String(it.key).replace(/^x:/, "")))) || ""),
    kind: isX ? "x_post" : "article",
    handle_or_outlet: String((it && (it.handle_or_outlet || it.src || it.source)) || "").replace(/^@/, "").replace(/^X /i, ""),
    url,
    published_utc: (it && (it.publishedAt || it.published_utc || it.at || it.created_at)) || "",
    text: (it && (it.text || it.body || it.title)) || "",
    tier: (it && it.tier) || "2",
    retrieved_at: meta.nowIso,
    flight: meta.flight
  };
}

// Topic rule (30 Nov 2026, after the 15:01 UK FAA "Traffic Report" leak): a trusted author is not enough. A review source
// must also carry an ANCHOR in the same item (text, title or article URL; X URLs only carry the handle, so they don't count):
// Starship, Super Heavy (not when preceded by another vehicle/company name: "Spectrum Super Heavy", "Isar ... Super Heavy"),
// a ship / booster number (Ship N, Booster N, S##, B##, IFT-N), Starbase or its sites (Boca Chica,
// Massey's, Mega Bay, Starfactory, Gigabay, Highway 4, OLM / launch mount / launch tower, chopsticks), or a named pad
// (Pad 1 / 2 / A / B, but not next to "LC-n" / "Launch Complex" / "SLC-n": Rocket Lab's LC-1 has a Pad 2 and Pads A / B).
// Generic event words (static fire, cryo, WDR, stacking, roll out / back, road or beach closure, catch, FAA licence,
// flyover, launch pad, Raptor, V1-V4, Flight N) never count on their own: other companies' rockets use them too (Stoke,
// Relativity, New Glenn, Vulcan). Two weaker anchors need an event (or site) word as well:
//  - "SpaceX" counts only in the same SENTENCE as an event word (SpaceX articles and asides are mostly Falcon 9 / Starlink);
//  - a Starbase-local author (LOCAL_AUTHORS: they post only about Starbase) counts with an event or site word in the same item.
const ANCHOR = /\b(?:star\s?ship|starbase|boca\s?chica|massey'?s?|mega\s?bay|starfactory|gigabay|booster\s?\d{1,2}\b|ship\s?\d{1,2}\b|[BS]\d{2}\b|ift-?\d|highway\s?4\b|hwy\s?4\b|olm\b|olp\b|orbital\s+launch\s+(?:pad|mount|site|tower)|launch\s+(?:tower|mount)|chopsticks|mechazilla)/i;
const PAD = /\bpad\s?(?:[12AB]|one|two)\b/gi;
const PAD_ELSEWHERE = /\b(?:s?lc-?\d+[a-z]?|launch\s+complex)\b/i; // within 40 characters either side of the pad name
const SUPER_HEAVY = /\bsuper\s?heavy\b/gi;
// "Super Heavy" is not an anchor when preceded (same sentence) by another vehicle/company name.
const OTHER_SH_NAME = /\b(?:isar(?:\s+aerospace)?|spectrum|blue\s+origin|new\s+glenn|new\s+shepard|rocket\s+lab|neutron|ula|vulcan|stoke|nova|relativity|terran|ariane|long\s+march)\b/i;
const SH_PREV_OK = /^(?:spacex|starship|the|a|an|this|that|their|its|our|one|two|first|next|elon|faa|gigabay|raptor|starfactory)$/i;
const SPACEX = /\bspace\s?x\b/i;
const EVENT = /\b(?:static\s+fire|cryo|wet\s+dress|wdr|full\s+stack|stack(?:ed|ing)?|destack|roll\s?out|roll(?:ed|s)?\s+(?:out|back)|road\s+(?:closure|closed|delays?)|beach\s+closure|catch|faa\s+licen[cs]e|fly-?overs?|launch\s+pad|suborbital|raptors?|V[1-4]\b|flight\s?\d{1,2}\b)/i;
const SITE = /\b(?:(?:launch|test|production|build)\s+site|pad|tower|sanchez|thrust\s+sim(?:ulator)?|cryo\s+stand|flame\s+trench)\b/i;
const LOCAL_AUTHORS = ["RGVaerialphotos", "Blobifie", "TrackingTheSB"];
const namedPad = (t) => [...t.matchAll(PAD)].some((m) => !PAD_ELSEWHERE.test(t.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40)));
const namedSuperHeavy = (t) => [...t.matchAll(SUPER_HEAVY)].some((m) => {
  const before = t.slice(0, m.index);
  const prev = (before.match(/([A-Za-z][A-Za-z0-9]*)[\s-]*$/) || [])[1] || "";
  if (prev && /^[A-Z]/.test(prev) && !SH_PREV_OK.test(prev)) return false; // "Spectrum Super Heavy"
  return !OTHER_SH_NAME.test((before.split(/(?<=[.!?])\s+|\n+/).pop() || "")); // "Isar ... Super Heavy"
});
function onTopic(s) {
  const url = String((s && s.url) || ""), isX = /(?:^https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\//i.test(url);
  const t = `${(s && s.text) || ""} ${(s && s.title) || ""} ${isX ? "" : url}`;
  if (ANCHOR.test(t) || namedPad(t) || namedSuperHeavy(t)) return true;
  const handle = String((s && s.handle_or_outlet) || (isX && (url.match(/(?:x|twitter)\.com\/([^/?#]+)/i) || [])[1]) || "").replace(/^@/, "").toLowerCase();
  if (LOCAL_AUTHORS.some((h) => h.toLowerCase() === handle) && (EVENT.test(t) || SITE.test(t))) return true;
  return t.split(/(?<=[.!?])\s+|\n+/).some((x) => SPACEX.test(x) && EVENT.test(x));
}

function collectAlreadyRead(xf, items, meta, { isTrustedItem } = {}) {
  const raw = [];
  for (const p of (xf && xf.posts) || []) raw.push(fromPost(p, meta));
  for (const it of (xf && xf.news) || []) raw.push(fromItem(it, meta));
  for (const it of items || []) raw.push(fromItem(it, meta));
  return raw.filter((s) => s.url && onTopic(s) && (!isTrustedItem || isTrustedItem(s)));
}

function appendAndPrune(store, incoming, { road, nowIso, cap = CAP } = {}) {
  const flight = (road && road.flight) || store.flight || null;
  const keepFrom = Number.isInteger(flight) ? flight - (FLIGHTS_KEPT - 1) : null;
  const sources = Array.isArray(store.sources) ? store.sources.slice() : [];
  const byUrl = new Map();
  for (const s of sources) {
    const u = normalizeUrl(s.url);
    if (u && !byUrl.has(u)) byUrl.set(u, s);
  }
  let added = 0, skipped = 0;
  for (const s of incoming || []) {
    const u = normalizeUrl(s.url);
    if (!u) { skipped++; continue; }
    if (byUrl.has(u)) { skipped++; continue; }
    const f = flightOf(s, road);
    if (keepFrom != null && f != null && f < keepFrom) { skipped++; continue; }
    byUrl.set(u, s);
    sources.push(s);
    added++;
  }
  let pruned = 0;
  let kept = sources.filter((s) => {
    if (keepFrom == null) return true;
    const f = flightOf(s, road);
    if (f == null) return true;
    if (f >= keepFrom) return true;
    pruned++;
    return false;
  });
  if (kept.length > cap) {
    kept.sort((a, b) => {
      const fa = flightOf(a, road), fb = flightOf(b, road);
      const pa = (fa == null || (keepFrom != null && fa >= keepFrom)) ? 1 : 0;
      const pb = (fb == null || (keepFrom != null && fb >= keepFrom)) ? 1 : 0;
      if (pa !== pb) return pb - pa;
      return publishedMs(b) - publishedMs(a);
    });
    pruned += kept.length - cap;
    kept = kept.slice(0, cap);
  }
  const changed = added > 0 || pruned > 0;
  const next = { ...store, sources: kept };
  if (flight) next.flight = flight;
  if (changed && nowIso) next.updated_at = nowIso;
  return { store: next, added, pruned, skipped, changed };
}

module.exports = {
  reviewWanted, sourcesPath, normalizeUrl, load, save, flightOf,
  collectAlreadyRead, appendAndPrune, fromPost, fromItem, onTopic, ANCHOR, PAD, SPACEX, EVENT, SITE, LOCAL_AUTHORS, CAP, FLIGHTS_KEPT
};
