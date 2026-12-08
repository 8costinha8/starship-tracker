/* X-first Road pipeline.
   Each run: read NEW posts (since_id) from the trusted accounts in ONE X search call, classify
   them all in ONE batched writer call (xAI Grok) as road (with a stage), news or skip,
   and turn every road post into a Road card of its own: the post's own photo (or a video's
   preview image), its link, @author credit and a short writer text. Posts within 48h about the
   same hardware merge into one card; the best media wins (video over photo). Articles never
   create Road cards. */
const logText_ = require("./log-text.js");
const crypto = require("crypto");

const XF_ACCOUNTS = require("./sources.js").handles(); // ONE source list (sources.js)
const OFFICIAL = new Set(require("./sources.js").ACCOUNTS.filter((a) => a.official).map((a) => a.handle.toLowerCase()));
const tiers = require("./source-tiers.js"); // Tier 1 confirmed / Tier 2 reported / Tier 3 rumour
const STARSHIP_WORDS = /starship|super ?heavy|booster|\bship ?\d|\b[bs]\d{2}\b|raptor|starbase|massey|chopsticks|mechazilla|static fire|flight \d+|olp|launch pad|faa/i;
const MERGE_MS = 48 * 3600000;
const XF_FIELDS = { "tweet.fields": "created_at,author_id,attachments,note_tweet,referenced_tweets,entities", expansions: "attachments.media_keys,author_id",
  "media.fields": "type,url,preview_image_url,variants,width,height,alt_text", "user.fields": "name,username,profile_image_url" };
const MAX_POSTS = 40; // posts classified per run; the rest wait in state.pending (none are dropped)
const PAGE_SIZE = 100, MAX_PAGES = 5; // search/recent pages read per run (next_token), up to 500 posts
const MAX_PENDING = 300;

function xfQuery() { return `(${[...XF_ACCOUNTS, ...tiers.extraAccounts()].map((a) => `from:${a}`).join(" OR ")}) -is:retweet -is:reply`; }

// One search/recent call. First run (no since_id): only learns the newest id, makes no cards.
async function fetchNewPosts({ token, sinceId, fetchFn = fetch, postCard }) {
  if (!token) return { posts: [], sinceId, calls: 0, why: "no X token" };
  const u = new URL("https://api.x.com/2/tweets/search/recent");
  u.searchParams.set("query", xfQuery());
  u.searchParams.set("max_results", sinceId ? String(PAGE_SIZE) : "10");
  if (sinceId) u.searchParams.set("since_id", sinceId);
  for (const [k, v] of Object.entries(XF_FIELDS)) u.searchParams.set(k, v);
  const data = [], inc = { media: [], users: [] };
  let j = null, first = null, calls = 0;
  do { // page through with next_token instead of stopping at one page
    if (j && j.meta && j.meta.next_token) u.searchParams.set("next_token", j.meta.next_token);
    const res = await fetchFn(u.toString(), { headers: { Authorization: `Bearer ${token}` } });
    calls++;
    if (!res.ok) { if (calls === 1) throw new Error(`X search HTTP ${res.status}`); break; } // later page failed: keep what we have
    j = await res.json(); first = first || j;
    data.push(...(j.data || [])); inc.media.push(...((j.includes || {}).media || [])); inc.users.push(...((j.includes || {}).users || []));
  } while (sinceId && j.meta && j.meta.next_token && calls < MAX_PAGES);
  const mediaByKey = Object.fromEntries((inc.media || []).map((m) => [m.media_key, m]));
  const usersById = Object.fromEntries((inc.users || []).map((x) => [x.id, x]));
  const newest = (first && first.meta && first.meta.newest_id) || data.reduce((a, p) => (!a || BigInt(p.id) > BigInt(a) ? p.id : a), sinceId);
  if (!sinceId) return { posts: [], sinceId: newest, calls, read: data.length, why: "first run — newest id remembered, no cards" };
  const posts = data.map((p) => postCard(p, mediaByKey, usersById))
    .filter((p) => p.author.username.toLowerCase() !== "elonmusk" || STARSHIP_WORDS.test(p.text)); // Elon: Starship posts only
  return { posts, sinceId: newest || sinceId, calls, read: data.length, pages: calls };
}

// Pre-flight milestone types: one Road entry per (type + flight + vehicle), Expected → In progress → Completed.
const MILESTONE_TYPES = ["cryo_test", "proof_test", "static_fire", "engines_installed", "stacked", "rollout", "wdr", "pad_work", "licence", "launch_date"];
const PHASES = ["expected", "progress", "completed"];
const MISSION_TOPICS = ["net", "catch", "objectives", "payload", "trajectory", "landing", "licence", "other"];
const CLASSIFY_SCHEMA = { type: "object", additionalProperties: false, required: ["entries"], properties: { entries: { type: "array", items: {
  type: "object", additionalProperties: false, required: ["item", "kind", "stage", "hardware", "text", "push_text", "card_text", "log_text", "status_line", "status", "event", "phase", "flight", "media_fit", "speculative", "inferred", "topic", "attribution", "confidence", "reason"],
  properties: { item: { type: "integer" }, kind: { type: "string", enum: ["road", "mission-update", "starship-news", "skip"] }, stage: { type: ["string", "null"] }, confidence: { type: ["number", "null"] },
    hardware: { type: ["string", "null"] }, text: { type: ["string", "null"] }, push_text: { type: ["string", "null"] }, card_text: { type: ["string", "null"] }, log_text: { type: ["string", "null"] }, status_line: { type: ["string", "null"] }, status: { type: ["string", "null"], enum: ["progress", "done", "confirmed", null] }, event: { type: ["string", "null"], enum: [...MILESTONE_TYPES, null] }, phase: { type: ["string", "null"], enum: ["expected", "progress", "completed", null] }, flight: { type: ["integer", "null"] }, media_fit: { type: ["string", "null"], enum: ["shows-event", "unrelated", "none", null] }, speculative: { type: ["boolean", "null"] }, inferred: { type: ["boolean", "null"] }, topic: { type: ["string", "null"], enum: [...MISSION_TOPICS, null] }, attribution: { type: ["string", "null"] }, reason: { type: "string" } } } } } };

// The whole vehicle registry (data/vehicles.json, scripts/fleet.js) so a post about later-flight hardware is classified, not skipped.
function fleetLine(road) {
  let reg = null; try { reg = require("./fleet.js").load(); } catch { return ""; }
  const cur = new Set((road.vehicles || []).map(String));
  const vs = Object.values((reg && reg.vehicles) || {}).filter((v) => v.type !== "pad" && !cur.has(v.id) && !["flight", "caught", "expended", "retired", "scrapped"].includes(v.state));
  if (!vs.length) return "Other tracked hardware: any booster or ship numbered after this flight's (later flights). A post about OTHER hardware is never \"skip\" just for being another flight: classify it \"starship-news\" with hardware and flight set (the tracker's vehicle registry files it).";
  return `Other tracked hardware (vehicle registry, later flights): ${vs.map((v) => v.id).join(", ")}, and any newer booster/ship number. A post about this OTHER hardware is never "skip" just for being another flight: classify it "starship-news" with hardware and flight set (the tracker's vehicle registry files it).`;
}
function classifyPrompt(road, posts, stages) {
  return `You sort new X posts for a Starship tracker's "Road to Flight ${road.flight}" page.
Vehicles for this flight: ${(road.vehicles || []).join(", ") || "unknown"}.
${fleetLine(road)}
For EVERY post return one entry: {item, kind, stage, hardware, text, push_text, card_text, log_text, status, event, phase, flight, media_fit, speculative, inferred, topic, attribution, reason}.
kind:
- "road": ONLY hardware and test progress toward Flight ${road.flight}: rollouts, cryo tests, static fires, engine installs/removals, stacking, pad work. It must be real (photo/video/report of actual events, incl. a trusted report such as "all engines installed" or a rollout due).
- "mission-update": anything about the UPCOMING Flight ${road.flight}'s MISSION itself (present or future facts only; a post about a flight that already flew, a recap, highlights, a video caption or "last week" is "starship-news", never a mission-update): launch date/NET, catch plans (booster and/or ship), flight objectives, payload, trajectory, landing/catch targets, licence-driven mission changes. Never a Road card. STARSHIP ONLY: a Falcon 9, Starlink, Dragon/Crew/CRS, Transporter or other non-Starship mission post (e.g. "Payload deployment sequence is complete", "Deployment of 24 Starlink satellites confirmed") is NEVER a mission-update (skip it); a post with no Starship/Flight ${road.flight} context is skip.
- "starship-news": real Starship news that is neither (long-term cadence plans, other flights, policy, the wider programme).
- "skip": anything else — memes, opinions, jokes, renders/artwork, polls, merch, livestream ads, vague hype, unrelated topics.
Read the post's [link: ...] title/description too: a teaser post linking an article counts for what the article reports about Flight ${road.flight}. If a post mixes long-term plans with a concrete Flight ${road.flight} item, classify it by that item.
stage (road only): one of ${stages.map((s) => `"${s.id}" (${s.name})`).join(", ")}; null otherwise.
${require("./purpose.js").promptRules(road)}
hardware (road only): the main hardware id in short form, e.g. "S42", "B22", "Pad 2", "FAA"; null if none.
status (road only, else null): "progress" if the post shows the stage is now under way (or restarted), "done" ONLY if it clearly says the stage is finished (e.g. static fire completed, licence issued), "confirmed" ONLY for an official launch date confirmation (Launch date stage); null if the post doesn't change the stage's status.
event (road only, else null): the concrete milestone the post shows actually HAPPENING: "cryo_test" (a cryo/proof test was done), "static_fire" (a static fire was done), "engines_installed" (Raptors fully installed), "stacked" (ship stacked on booster), "wdr" (wet dress rehearsal), "licence" (FAA launch licence issued); null for anything else (rollouts, plans, forecasts, removals).
milestone (road only): event above is also the milestone TYPE the post is about, even when it hasn't happened yet: ${MILESTONE_TYPES.map((t) => `"${t}"`).join(", ")}; null if none fits.
phase (road only, else null): "expected" (announced / about to happen, e.g. "B22 about to roll to Pad 2 for static fire"), "progress" (under way now), "completed" ONLY if the post clearly shows or says it happened / finished.
flight (road and mission-update, else null): the flight number the post is about if the post, its link or the vehicle list says so ("Flight 15" in the text → 15, even when Flight ${road.flight} is the tracked one); null if it does not say.
media_fit (road only, else null): "shows-event" if the post's own photo/video shows THIS milestone's hardware/place doing what the text says; "unrelated" if the media shows something else (a launch shot for a ground test, a render, a different vehicle); "none" if the post has no media.
speculative (road only, else null): true if the post's claim about THIS milestone is rumour, hope or speculation ("could", "hearing", "reportedly", "hopefully", a question), else false.
inferred (road only, else null): true if the post does not say the step happened and you are inferring it (e.g. "headed back to the production site" → "cryo done"), else false.
Accuracy: vehicle numbers, pad names and the phase must be exactly what the post says; never infer a number that isn't in the post.
text (road / mission-update, else null): ONE short plain sentence (max 20 words), no hashtags, no emojis, no @handles. Road: what happened. Mission-update: the mission fact exactly as the post states it, e.g. "The Flight ${road.flight} launch window opens at 22:45 UK." Use plan wording ("plans to", "will") ONLY when the post itself says so; a caption or a video title (e.g. "Catching a Starship from space") is not a plan: classify it "skip" or "starship-news".
push_text / card_text (road only, else null): two wordings of the same fact.
${require("./text-split.js").PROMPT_RULES}
topic (mission-update only, else null): one of ${MISSION_TOPICS.map((t) => `"${t}"`).join(", ")}.
log_text (road only, else null): the Flight Log line — MUST match card_text for the same post (one wording on the Flight Log and the Road card). ONE short plain sentence (max 15 words), vehicle + action + place, full names ("Ship 42", "Booster 22", "Pad 2"), ending with a full stop, e.g. "Ship 42 completed its cryo tests at Massey's.", "Booster 22 heads to Pad 2 for a potential static fire test.". A finished step says "completed" or "completes" (never finished/wrapped up). Write "its", never "it's"; no doubled words; never "is been"; never "Ship 42's completes"; no filler such as "has been transported" (say "heads back to" / "rolled to"). No times, dates, handles, links, source or outlet names. Keep hedges (could, reportedly). Satellites are "deployed".
status_line (road only, else null): the section's overview status line: short and direct, about 6 words (max 8), one line, the plain current state, ending with a full stop, same rules for ships and boosters, e.g. "No Flight 15 licence yet.", "Booster 22 static fire done.", "Ship 42 Raptors installed.", "Ship 42 heading to Massey's.", "Flight 15 NET 8 November.". No hedging filler, no reasons, no source or outlet names, no handles, links or times. Keep a real hedge in one word if needed ("Ship 43 cryo test possible.").
attribution (mission-update only, else null): who said it, 2-3 words, e.g. "Musk confirmed", "SpaceX", "FAA", "NSF reports". The text NEVER repeats the person or org named in the attribution: no "Elon Musk says …" when the credit is Elon Musk; write the fact itself, e.g. text "Flight ${road.flight} targets a double catch" (only if the post says so), attribution "Elon Musk".
Posts:
${posts.map((p, i) => `${i + 1}. @${p.author.username} ${p.created_at} [${p.media.length ? p.media.map((m) => m.type).join("+") : "no media"}]: ${p.text.replace(/\s+/g, " ").slice(0, 600)}${p.link && (p.link.title || p.link.description || p.link.lead) ? ` [link: ${[p.link.title, p.link.lead || p.link.description].filter(Boolean).join(" — ").replace(/\s+/g, " ").slice(0, 1000)}]` : ""}`).join("\n")}`;
}

async function classifyPosts(road, posts, stages, ask) {
  if (!posts.length) return [];
  const reply = await ask(classifyPrompt(road, posts, stages), { schema: CLASSIFY_SCHEMA, schemaName: "classify", unwrap: "entries", maxTokens: 8000 });
  const list = Array.isArray(reply) ? reply : (reply && reply.entries) || [];
  return posts.map((p, i) => {
    const r = list.find((x) => x && x.item === i + 1);
    if (r && r.kind === "news") r.kind = "starship-news"; // older wording
    if (!r || !["road", "mission-update", "starship-news", "skip"].includes(r.kind)) return { kind: "skip", reason: "no verdict" };
    if (r.kind === "mission-update" && (!MISSION_TOPICS.includes(r.topic) || !r.text)) return { kind: "skip", reason: "mission-update without a topic/text" };
    if (r.kind === "road" && (!stages.some((s) => s.id === r.stage) || !r.text)) return { kind: "skip", reason: "road without a valid stage/text" };
    return r;
  });
}

// Teaser posts that link a trusted outlet's article: read the article's opening paragraphs (plain
// HTTP GET, no API cost; at most 3 per run) so the classifier sees what the article reports.
const LINK_HOSTS = /(^|\.)(nasaspaceflight\.com|spacex\.com|faa\.gov)$/i;
const MAX_LINK_READS = 3;
function articleLead(html) {
  const body = String(html).replace(/<(script|style|figure|blockquote)[^]*?<\/\1>/gi, " ");
  const ps = [...body.matchAll(/<p[^>]*>([^]*?)<\/p>/gi)].map((m) => m[1].replace(/<[^>]+>/g, "").replace(/&#8217;|&rsquo;/g, "’").replace(/&#8220;|&#8221;|&quot;/g, '"').replace(/&amp;/g, "&").replace(/&nbsp;|\s+/g, " ").trim()).filter((t) => t.length > 60);
  return ps.join(" ").slice(0, 900);
}
async function readLinks(posts, fetchFn, log = () => {}) {
  let n = 0;
  for (const p of posts) {
    const u = p.link && p.link.url; let host = ""; try { host = new URL(u).hostname; } catch { continue; }
    if (!LINK_HOSTS.test(host) || p.link.lead || n >= MAX_LINK_READS) continue;
    n++;
    try { const r = await fetchFn(u, { headers: { "User-Agent": "Mozilla/5.0 starship-tracker" }, signal: AbortSignal.timeout(10000) }); if (r.ok) p.link.lead = articleLead(await r.text()); }
    catch (e) { log(`X-first: link not read (${host}: ${e.message})`); }
  }
  return n;
}
// The post's own media; a link-only post (no photo/video) uses its link card's image, as X shows it.
function postMedia(post) { return bestMedia(post.media) || (post.link && post.link.image ? { type: "photo", url: post.link.image } : null); }
function bestMedia(media) {
  const v = media.find((m) => m.type === "video" && m.poster);
  return v || media.find((m) => m.type === "photo" && m.url) || null;
}
const mediaRank = (m) => (!m ? 0 : m.type === "video" ? 2 : 1);
const hwKey = (s) => String(s || "").toUpperCase().replace(/^SHIP\s*/, "S").replace(/^BOOSTER\s*/, "B").replace(/\s+/g, "");

// media upgrade watch (media-watch.js): an upgraded or keep_image picture is never replaced by a later merge (no downgrade)
const lockedMedia = (h) => !!(h.media_locked || (h.media_override && (h.media_override.auto || h.media_override.keep_image)));
function overrideFor(post, m) {
  return { post_url: post.url, post_id: post.post_id, author: post.author.username, type: m.type === "video" ? "video" : "photo", image: m.type === "video" ? m.poster : m.url, ...(m.type === "video" && m.video_url ? { video_url: m.video_url } : {}) };
}

function dayLabel(iso) { return require("./push-sync.js").ukDay(iso); } // "13 Sep" (never "Sept")

// Build a new card or merge into a recent card about the same hardware. Returns {box, entry, merged}.
// Facts in the line must be in the post: every vehicle / pad number in text+hardware appears in the post (or its link card).
const IDS = /\b(?:(ship|booster|pad|olp|s|b)[\s-]?(\d{1,3}))\b/gi;
const normIds = (t) => [...String(t || "").matchAll(IDS)].map((m) => ({ s: "S", ship: "S", b: "B", booster: "B", pad: "P", olp: "P" })[m[1].toLowerCase()] + Number(m[2]));
function factsMatch(cls, post) {
  const src = new Set(normIds(`${post.text} ${post.link ? `${post.link.title || ""} ${post.link.description || ""} ${post.link.lead || ""}` : ""}`));
  return normIds(`${cls.text || ""} ${cls.hardware || ""}`).every((id) => src.has(id));
}
const phaseOf = (cls) => (PHASES.includes(cls.phase) ? cls.phase : cls.status === "done" || cls.status === "confirmed" ? "completed" : cls.status === "progress" ? "progress" : cls.event ? "completed" : "progress");
const milestoneKey = (type, flight, hw) => `${type}|${flight}|${hwKey(hw) || "-"}`;
// Context picture for an entry that hasn't happened yet: an earlier trusted post's (or road-media.json pick's)
// picture of the SAME hardware in the SAME stage — never a generic or a different-event shot. None → no picture.
function contextImage(road, stage, hardware, exceptId, picks = []) {
  const key = hwKey(hardware);
  if (!key || stage === "date") return null;
  const cands = [];
  for (const c of road.categories) if (c.id === stage) for (const h of c.history || []) {
    if (h.id === exceptId || hwKey(h.hardware) !== key || h.trust !== "trusted" || h.media_context) continue;
    const mo = h.media_override, ph = h.x_post && (h.x_post.media || []).find((x) => x.type === "photo" && x.url);
    if (mo && mo.image) cands.push({ image: mo.image, post_url: mo.post_url, author: mo.author, at: h.at, from: h.id });
    else if (ph) cands.push({ image: ph.url, post_url: h.x_post.url, author: h.x_post.author.username, at: h.at, from: h.id });
  }
  for (const pk of picks || []) if (pk && pk.category === stage && pk.image && new RegExp(`\\b${key.replace(/^PAD/, "Pad ?").replace(/^S(?=\\d)/, "(S|Ship ?)").replace(/^B(?=\\d)/, "(B|Booster ?)")}\\b`, "i").test(pk.entry || "")) cands.push({ image: pk.image, post_url: pk.post_url, author: pk.author, at: pk.at || null, from: "road-media", prefer: !!pk.context_only });
  cands.sort((a, b) => (!!b.prefer - !!a.prefer) || (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0)); // a hand-checked clear context shot wins, else newest
  const best = cands[0]; if (best) delete best.prefer;
  return best || null;
}
// the Road history limit lives in check-road.js LIMITS.historyPerBox (read at call time: check-road requires this file first)
function historyPerBox() { const n = Number(((require("./check-road.js") || {}).LIMITS || {}).historyPerBox); return Number.isFinite(n) && n > 0 ? n : 12; }
function placePost(road, post, cls, now = Date.now(), picks = []) {
  cls = { ...cls, text: require("./push-sync.js").cleanText(cls.text) }; // no public source names in app text
  const TS = require("./text-split.js"), confirmedCls = !cls.inferred && cls.speculative !== true && !cls.journey_likely;
  const pair = cls.text ? TS.pairFrom({ ...cls, push_text: (cls.push_text && require("./push-sync.js").cleanText(cls.push_text)) || logText_.cleanLogText(cls.log_text) || null, card_text: cls.card_text && require("./push-sync.js").cleanText(cls.card_text) }, { confirmed: confirmedCls }) : {}; // push_text (live) + card_text (past tense)
  const statusLine = logText_.cleanStatusLine(cls.status_line); // overview line (short); null → the box falls back to a shortened log line
  const logText = logText_.cleanLogText(cls.log_text) || logText_.cleanLogText(cls.text); // Flight Log line; falls back to text only when it passes the style lint
  const logDate = dayLabel(post.created_at); // the source post's own day, no time
  if (cls.stage !== "faa" && cls.stage !== "date") { const pb = require("./purpose.js").purposeFor(road, cls.text || "", post.text || "", { hardware: cls.hardware, box: cls.stage, confidence: cls.confidence, at: post.created_at }).box; if (pb !== cls.stage && road.categories.some((c) => c.id === pb)) cls = { ...cls, stage: pb }; }
  const box = road.categories.find((c) => c.id === cls.stage);
  let m = postMedia(post);
  if (cls.media_fit === "unrelated") m = null; // a picture that contradicts the text is worse than none
  const at = Date.parse(post.created_at) || now;
  const key = hwKey(cls.hardware);
  const flight = Number.isInteger(cls.flight) ? cls.flight : road.flight;
  const type = MILESTONE_TYPES.includes(cls.event) ? cls.event : null;
  const tier = tiers.tierOf(post, cls);
  const claimed = phaseOf(cls);
  // only Tier 1 moves a milestone past Expected; Tier 2 adds reported build-up; Tier 3 is Expected/rumour only
  const hedge = tier === 1 && tiers.hedged(cls); // Tier 1 "expected/hopefully" wording: label Expected, never Rumour
  // Tier 1 (Confirmed) and Tier 2 (Reported) move a milestone; Tier 3 rumours, hedged wording and inferred completions stay Expected/as-is
  const phase = tier <= 2 && !hedge && !cls.inferred ? claimed : "expected";
  const accurate = factsMatch(cls, post);
  const all = road.categories.flatMap((c) => (c.history || []).map((h) => ({ c, h })));
  // lifecycle: the open entry for this (milestone type + flight + vehicle), or the same completion re-reported within 48h
  const mk = type && milestoneKey(type, flight, cls.hardware);
  const life = mk && all.find(({ c, h }) => c.id === cls.stage && h.milestone && h.milestone.key === mk && (h.milestone.phase !== "completed" || Math.abs(at - Date.parse(h.at)) <= MERGE_MS));
  if (life) {
    const h = life.h, from = h.milestone.phase;
    h.x_posts = [...new Set([...(h.x_posts || []), post.post_id])];
    if ((tier === 3 || cls.inferred) && h.milestone.phase !== "expected") { // a rumour never rewrites an advanced entry: it goes under it as a line
      if (cls.inferred) h.trust = "unconfirmed";
      h.updates = [{ date: dayLabel(post.created_at), log_date: logDate, at: new Date(at).toISOString(), text: cls.text, ...pair, ...(logText ? { log_text: logText, card_text: logText } : {}), url: post.url, src: `@${post.author.username}`, tier, reported: claimed }, ...(h.updates || [])].slice(0, 20);
      return { box: life.c, entry: h, merged: true, phase: null, accurate, tier };
    }
    const to = accurate && PHASES.indexOf(phase) > PHASES.indexOf(from) ? phase : from;
    // 7 Dec (S43 recap fix): a SAME-EVENT RECAP (the entry's milestone is already completed, the later post re-reports the
    // completion with no phase move: "SpaceX completed pre-flight testing of Ship 43" after the 5 Dec six-engine firing) never
    // rewrites the row: no new text, time, link or picture, so it never leads the card, never stretches a round's dates and
    // never makes a new round. It is kept under the row as a hidden same_event update (display history_only). A post of a
    // DIFFERENT firing class (single vs all-engine) is a new event, not a recap (same-claim.js leadNewestMilestone splits it).
    // Launch date posts keep F5 (newest date wins). Data only: r.phase stays null either way, so no push changes.
    const fireDiff = (() => { const SC = require("./same-claim.js"), a = SC.fireClass(cls.text), b = SC.fireClass(h.card_text || h.text); return !!(a && b && a !== b); })();
    if (from === "completed" && claimed === "completed" && to === from && type !== "launch_date" && h.text !== cls.text && !fireDiff) {
      if (!(h.updates || []).some((u) => u && u.url && u.url === post.url))
        h.updates = [...(h.updates || []), { date: dayLabel(post.created_at), log_date: logDate, at: new Date(at).toISOString(), text: cls.text, ...(logText ? { log_text: logText, card_text: logText } : { card_text: cls.text }), url: post.url, src: `@${post.author.username}`, tier, phase: "completed", same_event: true, recap: true, display: "history_only", x_post: post }];
      return { box: life.c, entry: h, merged: true, phase: null, accurate, tier, recap: true };
    }
    if (to !== from || h.text !== cls.text) { // build-up: the older line goes under the entry; the entry shows the latest
      h.updates = [{ date: h.date, ...(h.log_date ? { log_date: h.log_date } : {}), at: h.at, text: h.x_text || h.text, ...(h.push_text ? { push_text: h.push_text } : {}), ...(h.card_text ? { card_text: h.card_text } : {}), ...(h.log_text ? { log_text: h.log_text } : {}), url: h.url, src: h.src, phase: from, tier: h.tier }, ...(h.updates || [])].slice(0, 20);
      h.tier = tier; if (hedge) h.hedged = true; else delete h.hedged; if (tier === 3 && claimed !== "expected") h.reported = claimed; else delete h.reported;
      if (cls.inferred) h.trust = "unconfirmed"; // the writer inferred the step from indirect evidence: shown, never moves a phase
      // a confirmed milestone card (media-cascade text_locked): wording, time, link and source post stay; only the phase moves
      // F5 (newest date wins): for the Launch date box the wording IS the fact, so a locked card still takes a NEWER date post
      // (a scrub / new NET); every other box keeps its locked wording. An older or same-time post never rewrites it.
      const dateTakesNewer = type === "launch_date" && at > Date.parse(h.at || 0) && h.text !== cls.text;
      const dateOlder = type === "launch_date" && at < Date.parse(h.at || 0); // a late, older date post never rolls the box back
      if ((h.text_locked && !dateTakesNewer) || dateOlder) { h.updates.shift(); } else { if (h.text_locked) { delete h.text_locked; delete h.media_locked; }
      if (logText) h.log_text = logText; else delete h.log_text;
      if (statusLine) h.status_line = statusLine; else delete h.status_line;
      delete h.push_text; delete h.card_text; Object.assign(h, { date: dayLabel(post.created_at), log_date: logDate, at: new Date(at).toISOString(), text: cls.text, x_text: cls.text, ...pair, url: post.url, src: `@${post.author.username}`, x_post: post });
      if (logText) h.card_text = logText; // Flight Log and Road card share one wording for the same post
      }
    }
    if (h.updates) h.updates = h.updates.filter((u) => !logText_.isRejected(road, life.c.id, u) && !logText_.isMonthMixup(h, u)); // a rejected or month-mixed-up line never comes back
    if (!accurate) h.updates[0] && (h.updates[0].note = "later post did not match the vehicle/pad numbers; status unchanged");
    if (m && (claimed === "completed" || cls.media_fit === "shows-event")) { if (!lockedMedia(h)) { h.media_override = overrideFor(post, m); delete h.frameChecked; if (h.alt_media) h.alt_media.show = false; } delete h.media_context; } // real media of the event itself
    else if (!h.media_override && !h.media_context) { const cx = contextImage(road, cls.stage, cls.hardware, h.id, picks); if (cx) h.media_context = cx; }
    h.milestone.phase = to;
    if (to === "completed") { h.complete = true; if (!h.completed_at && claimed === "completed") { h.completed_at = new Date(at).toISOString(); h.completed_src = post.url; } } // header time: the first post reporting the completion
    if (h.log_text && h.trust !== "unconfirmed" && require("./summary-scope.js").inScope(road, h)) life.c.log_latest = h.status_line || require("./cleanup.js").shortLine(h.log_text); // the section's current outcome
    return { box: life.c, entry: h, merged: true, phase: to !== from ? { from, to } : null, accurate, tier };
  }
  const prev = !type && key && all.find(({ c, h }) => h.x_first && !h.milestone && c.id === cls.stage && hwKey(h.hardware) === key && Math.abs(at - Date.parse(h.at)) <= MERGE_MS);
  if (prev) {
    const h = prev.h;
    h.x_posts = [...new Set([...(h.x_posts || []), post.post_id])];
    // F5 (newest date wins), non-milestone path: a Launch date post with a NEWER, different date replaces the box wording (a scrub / new NET);
    // the older line goes under it. An older or same-time post never rolls the box back. Other boxes are untouched.
    if (cls.stage === "date" && at > Date.parse(h.at || 0) && cls.text && h.text !== cls.text) {
      h.updates = [{ date: h.date, ...(h.log_date ? { log_date: h.log_date } : {}), at: h.at, text: h.x_text || h.text, url: h.url, src: h.src }, ...(h.updates || [])].slice(0, 6);
      if (h.text_locked) { delete h.text_locked; delete h.media_locked; }
      delete h.push_text; delete h.card_text; delete h.log_text; delete h.status_line;
      Object.assign(h, { date: dayLabel(post.created_at), log_date: logDate, at: new Date(at).toISOString(), text: cls.text, x_text: cls.text, ...pair, url: post.url, src: `@${post.author.username}`, x_post: post });
      if (logText) { h.log_text = logText; h.card_text = logText; }
      if (statusLine) h.status_line = statusLine;
      if (require("./summary-scope.js").inScope(road, h) && h.trust !== "unconfirmed" && require("./road-rules.js").latestAllowed(prev.c.id, cls.text)) { prev.c.latest = cls.text.slice(0, 160); if (statusLine || logText) prev.c.log_latest = statusLine || require("./cleanup.js").shortLine(logText); }
    }
    const cur = h.media_override ? { type: h.media_override.type } : null;
    if (m && mediaRank(m) > mediaRank(cur) && !lockedMedia(h)) { h.media_override = overrideFor(post, m); delete h.frameChecked; if (h.alt_media) h.alt_media.show = false; h.x_post = post; h.url = post.url; }
    return { box: prev.c, entry: h, merged: true, accurate, tier };
  }
  const official = OFFICIAL.has(post.author.username.toLowerCase());
  const entry = { id: "x-" + post.post_id, date: dayLabel(post.created_at), log_date: logDate, at: new Date(at).toISOString(), text: cls.text, x_text: cls.text, ...pair, ...(logText ? { log_text: logText, card_text: logText } : {}), ...(statusLine ? { status_line: statusLine } : {}),
    url: post.url, src: `@${post.author.username}`, trust: "trusted", ...(official ? { official: true } : {}), x_first: true, stage: cls.stage,
    hardware: cls.hardware || null, ...(Number.isInteger(cls.flight) ? { flight: cls.flight } : {}) /* optional flight tag (not asked for yet: untagged = the app's default) */, x_post: post, x_posts: [post.post_id], xChecked: true, imageChecked2: true,
    ...(m && (claimed !== "expected" || cls.media_fit === "shows-event") ? { media_override: overrideFor(post, m) } : {}) };
  if (!accurate) entry.trust = "unconfirmed"; // numbers in the line aren't in the post: shown with the Unconfirmed tag, never moves a status
  entry.tier = tier; if (hedge) entry.hedged = true; if (tier === 3 && claimed !== "expected") entry.reported = claimed;
  if (cls.inferred) entry.trust = "unconfirmed";
  { const d = require("./road-rules.js").testBoxDisplay(box.id, cls.text); if (d) entry.display = d; } // 7 Dec: a trip / rollback row on a test card is never its lead (display only, no push change)
  if (type) { entry.milestone = { key: mk, type, flight, hardware: key || null, phase }; if (!Number.isInteger(entry.flight) && flight !== road.flight) entry.flight = flight; if (phase === "completed") entry.complete = true; }
  if (!entry.media_override && type) { const cx = contextImage(road, cls.stage, cls.hardware, entry.id, picks); if (cx) entry.media_context = cx; }
  box.history = [entry, ...(box.history || [])]; require("./history-cap.js").capHistory(box, historyPerBox(), road, new Date(now)); // agreed Flight Log rows are never trimmed
  if (require("./summary-scope.js").inScope(road, entry) && entry.trust !== "unconfirmed" && require("./road-rules.js").latestAllowed(box.id, cls.text)) { box.latest = cls.text.slice(0, 160); if (statusLine || logText) box.log_latest = statusLine || require("./cleanup.js").shortLine(logText); } // a later flight's post never becomes this flight's headline
  return { box, entry, merged: false, accurate, tier, phase: type ? { from: null, to: phase } : null };
}


// Guards run before a road post becomes a card (no card → no push).
// 1. Propellant loading / chill-down / frost on a vehicle that already finished cryo, or that is in its
//    static fire campaign, is the static fire flow — never a new cryo test.
const CHILL = /\b(frost\w*|propellant|prop[- ]?load\w*|loading|chill[- ]?down|chilling|lox|ch4|methane|detank\w*|vent\w*|tanking)\b/i;
const EXPLICIT_CRYO = /\b(cryo\w*|proof[- ]?test\w*|massey'?s)\b/i;
const EVENT_WORDS = { cryo_test: /\b(cryo\w*|proof[- ]?test\w*)\b/i, static_fire: /\bstatic[- ]?fir\w*|\bspin[- ]?prime\b/i, engines_installed: /\b(raptors?|engines?)\b/i, stacked: /\bstack\w*/i, wdr: /\b(wdr|wet dress)\b/i, licence: /\blicen[cs]e\b/i };
const NEW_TEST = /\b(new|another|second|third|again|repeat\w*|re-?test\w*|additional|more)\b/i;
const sentences = (t) => String(t || "").replace(/https?:\/\/\S+/g, " ").split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
const doneFor = (road, type, flight, hw) => { const mk = milestoneKey(type, flight, hw); return road.categories.some((c) => (c.history || []).some((h) => h.milestone && h.milestone.key === mk && h.milestone.phase === "completed")); };
const staticBox = (road) => road.categories.find((c) => c.id === "static") || road.categories.find((c) => /static/i.test(c.name || ""));
const MASSEY = /\bmassey'?s?\b/i;
const CRYO_DONE_RE = /\b(complet\w*|finish\w*|done|after)\b[^.]*\bcryo|\bcryo\w*[^.]*\b(complete\w*|done|finished)\b/i;
// Cryo finished for this vehicle? milestone record, or a "completed … cryo" line in the cryo box naming it.
function cryoDone(road, hw, flight = road.flight) {
  if (!hw) return false;
  if (doneFor(road, "cryo_test", flight, hw)) return true;
  const key = hwKey(hw), cb = road.categories.find((c) => c.id === "cryo");
  return !!(cb && (cb.history || []).some((h) => normIds(`${h.hardware || ""} ${h.text || ""}`).includes(key) && CRYO_DONE_RE.test(h.text || "")));
}
// "static" | "cryo" | null for a Massey's post (null: not about Massey's).
function masseyStage(road, text, hw, flight) {
  if (!MASSEY.test(text || "")) return null;
  if (/\bstatic[- ]?fir\w*|\bspin[- ]?prime|\bengine test|\braptor\w* (?:test|fir)/i.test(text)) return "static";
  if (/\b(new|another|additional|re-?)\s*cryo/i.test(text)) return "cryo";
  if (cryoDone(road, hw, flight)) return "static";
  return /\bcryo|proof/i.test(text) ? "cryo" : null;
}
const ROLLBACK = /\b(?:roll(?:s|ed|ing)? back|back (?:at|to|in(?:to)?|inside)|return(?:s|ed|ing)? to|left massey'?s|moved (?:back )?(?:in)?to|heads? back|headed back)\b/i;
const MEGABAY = /\bmega ?bay(?: ?\d)?\b|\bMB ?\d\b|\bproduction site\b|\bhigh ?bay\b/i;
// latest completed test of hw for this flight (by time): { stage, label } or null
function rollbackStage(road, text, hw, flight) {
  if (!hw || !ROLLBACK.test(text || "") || !MEGABAY.test(text || "") || /\b(?:out of|leav\w* (?:the )?mega ?bay|to (?:the )?(?:pad|launch site|orbital launch)|rolls? out)\b/i.test(text || "")) return null;
  let best = null;
  for (const [type, stage, label] of [["cryo_test", "cryo", "cryo tests"], ["static_fire", "static", "static fires"]]) {
    const mk = milestoneKey(type, flight, hw);
    for (const c of road.categories || []) for (const h of c.history || []) if (h.milestone && h.milestone.key === mk && h.milestone.phase === "completed") {
      const t = Date.parse((h.x_post && h.x_post.created_at) || h.at) || 0; if (!best || t > best.t) best = { t, stage, label }; }
  }
  const ms = road.milestones && road.milestones[hwKey(hw)], sf = ms && ms.static_fire && ms.static_fire.dates;
  const sft = sf && sf.length ? Math.max(...sf.map((d) => Date.parse(d) || 0)) : 0;
  if (sft && (!best || sft > best.t)) best = { t: sft, stage: "static", label: "static fires" };
  return best;
}
// Hedged completion ("appears to have completed", "likely completed", "seems to have finished") is never a completion:
// such a post can show progress but never marks a milestone, a status or a box complete.
const HEDGED_DONE = /\b(?:appears?|appeared|seems?|seemed|looks? like|looked like|likely|probably|possibly|presumably|apparently|may|might|could|should)\b(?:\s+(?:to\s+)?(?:have\s+|has\s+|be\s+|been\s+|now\s+)*)?(?:\w+\s+){0,2}?(?:completed?|finished|done|wrapped(?:\s+up)?|concluded|complete)\b/i;
function hedgeGuard(post, v) {
  if (!v || v.kind !== "road") return v;
  const said = [post && post.text, v.text, v.log_text, v.status_line].filter(Boolean).join(" \n ");
  if (!HEDGED_DONE.test(said)) return v;
  if (phaseOf(v) !== "completed" && v.status !== "done") return v;
  return { ...v, phase: "progress", status: v.status === "done" ? "progress" : v.status, inferred: true, hedged: true };
}
function guardPost(road, post, v0) {
  const v = hedgeGuard(post, v0);
  const g = guardPostInner(road, post, v);
  return g.skip || g.v !== v ? g : { v };
}
const journey = require("./journey.js");
const JOURNEY_EVENT = { cryo: "cryo_test", static: "static_fire" };
function journeyVerdict(road, post, v) {
  const hw = hwKey(v.hardware);
  if (!hw || !road.journeys || !road.journeys[hw] || !["cryo", "static", "pad", "raptor"].includes(v.stage)) return { v };
  const r = journey.route(road, post.text || "", hw, { at: post.created_at, id: "x-" + post.post_id });
  if (r.why === "other vehicle") return { skip: `journey: post is not about ${hw} (strict vehicle match)` };
  if (!r.card || !road.categories.some((c) => c.id === r.card)) return { v };
  const nv = { ...v, stage: r.card, ...(r.text ? { text: r.text, push_text: r.push_text || r.text, card_text: r.card_text || null, log_text: null, status_line: null } : {}), ...(r.likely ? { journey_likely: true } : {}) };
  if (r.card !== v.stage) { nv.event = JOURNEY_EVENT[r.card] || null; if (phaseOf(v) === "completed" && !(r.evidence === r.card && journey.signals(post.text).doneReal)) { nv.phase = "progress"; if (nv.status === "done") nv.status = "progress"; } }
  if (r.likely && phaseOf(nv) === "completed") { nv.phase = "progress"; if (nv.status === "done") nv.status = "progress"; }
  if (r.card !== v.stage || r.text) nv.journey = true;
  if (r.card !== v.stage || r.text) nv.reason = `${v.reason || ""} [guard: journey ${hw} @ ${(road.journeys[hw] || {}).location || "?"} → ${r.card}${r.likely ? " (likely)" : ""}]`;
  return { v: nv };
}
function guardPostInner(road, post, v) {
  if (!v || v.kind !== "road") return { v };
  const flight = Number.isInteger(v.flight) ? v.flight : road.flight, hw = v.hardware, text = post.text || "";
  const tier = tiers.tierOf(post, v);
  const isCryo = v.event === "cryo_test" || v.stage === "cryo";
  // (1) chill-down / prop load → static fire
  if (isCryo && hw && CHILL.test(text) && !EXPLICIT_CRYO.test(text)) {
    const sb = staticBox(road);
    const inStatic = /static/i.test(text) || doneFor(road, "cryo_test", flight, hw) || (sb && (sb.history || []).some((h) => hwKey(h.hardware) === hwKey(hw)));
    if (sb && inStatic) v = { ...v, stage: sb.id, event: "static_fire", phase: v.phase === "completed" ? "progress" : v.phase, status: v.status === "done" ? "progress" : v.status, reason: `${v.reason || ""} [guard: propellant load/chill-down during static fire → static fire, not cryo]` };
  }
  // (1b) Massey's never defaults to cryo: purpose + vehicle state decide. A vehicle that already completed cryo
  //      (or a post that names a static fire / engine test) going to / at Massey's is the static fire campaign.
  const m = masseyStage(road, text, hw, flight);
  if (m === "static" && (v.event === "cryo_test" || v.stage === "cryo")) {
    const sb = staticBox(road);
    if (sb) v = { ...v, stage: sb.id, event: "static_fire", phase: v.phase === "completed" && !/static|fir/i.test(text) ? "progress" : v.phase, reason: `${v.reason || ""} [guard: Massey's trip after cryo done → static fire, not cryo]` };
  }
  // (1c) a rollback / return to the Megabay (production site) is not a test and not pad work: it follows the vehicle's
  //      latest COMPLETED test (static fire after a static fire campaign, cryo after cryo), never completes anything,
  //      and its wording names that test ("after static fires", not a guessed "after cryo tests").
  const rb = rollbackStage(road, text, hw, flight);
  if (rb && ["cryo", "static", "pad"].includes(v.stage)) {
    const box = rb.stage === "static" ? staticBox(road) : road.categories.find((c) => c.id === rb.stage);
    const fix = (t) => (t ? String(t).replace(/after (?:its |the )?(?:cryo(?:genic)?(?: proof)? tests?|static[- ]fires?|testing)/i, `after ${rb.label}`) : t);
    if (box) v = { ...v, stage: box.id, event: null, phase: "progress", status: null, text: fix(v.text), log_text: fix(v.log_text), status_line: v.status_line && /complet/i.test(v.status_line) ? null : v.status_line,
      reason: `${v.reason || ""} [guard: rollback to the Megabay after the latest completed test (${rb.label}) → ${box.id}]` };
  }
  // (1d) vehicle journey memory (scripts/journey.js): once a tracked vehicle has a saved journey (road.journeys), its
  //      location + open test decide the card: ambiguous moves → Pad (likely), returns/stand lifts follow the open or
  //      just-finished test, frost by place (Massey's/cryo stand → cryo; stacked on the pad → Pad; static fire stand +
  //      engines → static fire). Strict vehicle match: a post about another vehicle never lands on this one's card.
  const jv = journeyVerdict(road, post, v);
  if (jv.skip) return jv;
  v = jv.v;
  const type = MILESTONE_TYPES.includes(v.event) ? v.event : null;
  // (2) vehicle and event from the SAME sentence of the post
  if (type && hw && EVENT_WORDS[type]) {
    const key = hwKey(hw), ss = sentences(text);
    // "Starship 43" (SpaceX's own name) = S43 for this guard (Tusk HOLD 18:21 UK: SpaceX 6 Dec 17:15 was skipped here); a dotted
    // "Starship 43.1" is a test tank, never S43.
    const starIds = (s) => [...String(s || "").matchAll(/\bStarship[\s-]?(\d{2,3})(?![.\d])\b/gi)].map((m) => "S" + Number(m[1]));
    const has = (s) => [...normIds(s), ...starIds(s)].includes(key.replace(/^PAD/, "P"));
    if (ss.some((s) => EVENT_WORDS[type].test(s)) && !ss.some((s) => has(s) && EVENT_WORDS[type].test(s))) return { skip: `vehicle ${hw} and ${type} are not in the same sentence of the post` };
  }
  // (3) a vehicle that already completed this section: no card, no push — unless a Tier 1 source explicitly says a new test
  if (type && hw && doneFor(road, type, flight, hw)) {
    const explicitNew = tier === 1 && sentences(text).some((s) => EVENT_WORDS[type] && EVENT_WORDS[type].test(s) && NEW_TEST.test(s));
    const sameReport = phaseOf(v) === "completed"; // a re-report of the completion merges as before (no status move)
    if (!explicitNew && !sameReport) return { skip: `${hw} already completed ${type} for Flight ${flight}; only a Tier 1 post explicitly saying a new test re-opens it` };
  }
  return { v };
}

/* Grok-call savers (free, conservative). 1) prefilter: a post that names a NON-Starship launch (Falcon 9 /
   Falcon Heavy, or another provider's rocket) and has NO Starship-ish word at all is skipped without Grok.
   Any Starship word (vehicle, pad, site, test, FAA, the road's own vehicles…) sends it to Grok as before.
   2) verdict cache: a post whose normalised author+text+link was already classified in the last
   VCACHE_MS reuses that verdict (repeat posts, re-shared livestream titles). Kept in state.xFirst.vcache. */
const OTHER_LAUNCH = /\bfalcon ?(?:9|heavy)\b|\bisro\b|\b[gp]slv\b|long march|\bariane ?6?\b|\bvulcan\b|\belectron\b|new glenn|\bsoyuz\b/i;
const KEEP_WORDS = /starship|super ?heavy|booster|\bship\b|\b[bs] ?\d{1,3}\b|flight ?\d|raptor|starbase|massey|megabay|gigabay|\bpad\b|\bolm\b|\bolp\b|chopstick|mechazilla|\btower\b|cryo|static|stack|\bwdr\b|\bfaa\b|catch|\bhls\b|\btank|ift|boca chica|texas|v3/i;
function prefilter(road, p) {
  const t = `${p.text || ""} ${p.link ? [p.link.title, p.link.description, p.link.lead].filter(Boolean).join(" ") : ""}`;
  const keep = KEEP_WORDS.test(t) || (road.vehicles || []).some((v) => v && t.toLowerCase().includes(String(v).toLowerCase()));
  if (keep) return null;
  if (!OTHER_LAUNCH.test(t)) return null;
  return { kind: "skip", reason: `prefilter: non-Starship launch (${t.match(OTHER_LAUNCH)[0]}), no Starship word — no Grok call` };
}
const VCACHE_MS = 3 * 86400000, VCACHE_MAX = 300;
const postHash = (p) => crypto.createHash("sha1").update([String(p.author && p.author.username || "").toLowerCase(), String(p.text || "").replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim().toLowerCase(), p.link ? String(p.link.title || "") : ""].join("|")).digest("hex").slice(0, 16);
async function classifyWithSavers(road, posts, stages, ask, xs, now, log = () => {}) {
  const cache = (xs.vcache || []).filter((c) => now - c.at < VCACHE_MS);
  const out = new Array(posts.length), todo = [];
  posts.forEach((p, i) => {
    const pf = prefilter(road, p); if (pf) { out[i] = pf; return; }
    const hit = cache.find((c) => c.h === postHash(p)); if (hit) { out[i] = { ...hit.v, reason: `${hit.v.reason || ""} (cached verdict, no Grok call)`.trim() }; return; }
    todo.push(i);
  });
  if (posts.length - todo.length) log(`X-first: ${posts.length - todo.length} post(s) settled without Grok (prefilter/cache), ${todo.length} sent to Grok`);
  if (todo.length) {
    const got = await classifyPosts(road, todo.map((i) => posts[i]), stages, ask);
    todo.forEach((i, k) => { out[i] = got[k]; if (got[k] && got[k].reason !== "no verdict") cache.push({ h: postHash(posts[i]), at: now, v: got[k] }); });
  }
  return { verdicts: out, vcache: cache.slice(-VCACHE_MAX), grok: todo.length ? 1 : 0 };
}

// The whole step. ask(prompt, opts) → JSON (writer.askJson). Returns cards, news items, state.
async function runXFirst(road, state, { token, fetchFn, ask, postCard, log = console.log, now = Date.now(), maxCards = 5, status = null, milestone = null, linkFetch = null, picks = [], pushHistory = null }) {
  const xs = state.xFirst || {};
  const got = await fetchNewPosts({ token, sinceId: xs.sinceId, fetchFn, postCard });
  const seen = new Set(xs.seen || []);
  const posts = [...(xs.pending || []), ...got.posts].filter((p, i, a) => !seen.has(p.post_id) && a.findIndex((q) => q.post_id === p.post_id) === i);
  const all = posts.splice(MAX_POSTS); // beyond this run's budget → next run (since_id has moved on, so they must not be dropped)
  const waiting = [...all];
  if (all.length) log(`X-first: ${all.length} more post(s) wait for the next run`);
  const used = {}, flightOf = (v) => (Number.isInteger(v && v.flight) ? v.flight : road.flight), full = (v) => (used[flightOf(v)] || 0) >= maxCards, take = (v) => { used[flightOf(v)] = (used[flightOf(v)] || 0) + 1; };
  const review = [];
  log(`X-first: ${got.calls} X call(s), ${got.read || 0} read, ${posts.length} new post(s)${got.why ? ` — ${got.why}` : ""}`);
  const stages = road.categories.map((c) => ({ id: c.id, name: c.name }));
  let verdicts = [], vcache = (xs.vcache || []);
  if (posts.length && linkFetch) await readLinks(posts, linkFetch, log);
  if (posts.length) {
    try { const cw = await classifyWithSavers(road, posts, stages, ask, xs, now, log); verdicts = cw.verdicts; vcache = cw.vcache; }
    catch (e) { log(`X-first: writer failed (${e.message}) — posts retried next run`); return { cards: [], merged: [], news: [], missions: [], state: { ...xs }, calls: got.calls, read: got.read || 0, retry: true, posts: got.posts || [] }; /* since_id not advanced */ }
  }
  const cards = [], merged = [], newsItems = [], missions = [], r0 = {};
  posts.forEach((p, i) => {
    let v = verdicts[i];
    seen.add(p.post_id);
    if (v.reason === "no verdict" && !p.retry) { seen.delete(p.post_id); waiting.push({ ...p, retry: 1 }); return log(`X-first: no verdict for @${p.author.username} ${p.post_id} — retried next run`); } // the writer skipped it: one more try
    if (v.kind === "mission-update") { // that flight's mission line (no Road card); shares that flight's per-run cap
      if (full(v)) { seen.delete(p.post_id); waiting.push(p); return log(`X-first: cap reached — @${p.author.username} ${p.post_id} waits`); }
      take(v); missions.push({ post: p, topic: v.topic, text: v.text, attribution: v.attribution || null });
      return log(`X-first: mission-update/${v.topic} @${p.author.username} ${p.post_id} — ${v.text}`);
    }
    if (v.kind === "starship-news") newsItems.push({ key: `x:${p.post_id}`, title: p.text.slice(0, 200), text: p.text, url: p.url, publishedAt: p.created_at, src: `X @${p.author.username}`, source: `@${p.author.username}`, tier: OFFICIAL.has(p.author.username.toLowerCase()) ? "official" : "trusted" });
    { // 8 Dec (Tusk live check of c0c7eea): a trusted spotter relaying a livestream ("LIVE:", "livestream shows", "on the stream") is not a confirmation.
      // A roll to the pad it reports makes no Road card (no card switch); it goes to the news pushes as a fix 9 likely claim.
      const LC = require("./likely-claim.js");
      if (v.kind === "road" && !isOfficial(p) && LC.isStreamRelay(p.text)) {
        const hw = hwKey(v.hardware) || (require("./fleet.js").idsIn(p.text)[0] || null);
        const rc = hw ? LC.relayClaim(p.text, hw, { road }) : null;
        if (rc) {
          if (!newsItems.some((it) => it.key === `x:${p.post_id}`)) newsItems.push({ key: `x:${p.post_id}`, title: p.text.slice(0, 200), text: p.text, url: p.url, publishedAt: p.created_at, src: `X @${p.author.username}`, source: `@${p.author.username}`, tier: "trusted", stream_relay: true });
          return log(`X-first: livestream relay @${p.author.username} ${p.post_id} → likely claim only ("${rc.line}"), no Road card`);
        }
      }
    }
    if (v.kind !== "road") return log(`X-first: ${v.kind} @${p.author.username} ${p.post_id} — ${v.reason || ""}`);
    const g = guardPost(road, p, v);
    if (g.skip) return log(`X-first: guard skipped @${p.author.username} ${p.post_id} — ${g.skip}`);
    if (g.v !== v) { log(`X-first: guard re-staged @${p.author.username} ${p.post_id} ${v.stage} → ${g.v.stage}`); v = g.v; verdicts[i] = v; }
    if (!v.hardware && !Number.isInteger(v.flight) && !["date", "faa"].includes(v.stage)) { review.push({ post_id: p.post_id, url: p.url, author: p.author.username, at: p.created_at, text: p.text.slice(0, 500), stage: v.stage, suggested: v.text, reason: "road post with no vehicle or flight tag (launch date / FAA posts belong to the tracked flight and are not queued)" }); return log(`X-first: untagged @${p.author.username} ${p.post_id} → review queue`); }
    if (full(v)) { seen.delete(p.post_id); waiting.push(p); return log(`X-first: card cap reached for Flight ${flightOf(v)} — @${p.author.username} ${p.post_id} waits`); }
    if (pushHistory && v.event) { // B. staleness: a recap or a re-report of a milestone already pushed on an earlier day makes no card (and no push)
      const st = require("./push-gate.js").staleCheck({ title: "", body: v.log_text || v.text || "", at: p.created_at, url: p.url, source_text: p.text, has_media: !!(p.media && p.media.length) }, pushHistory, { vehicles: road.vehicles || [] });
      if (st.stale) { (r0.stale = r0.stale || []).push({ post: p, reason: st.reason, media_only: !!st.media_only }); return log(`X-first: stale @${p.author.username} ${p.post_id} — ${st.reason}${st.media_only ? " (media-only: the cascade may swap the picture)" : ""} — no card, no push`); }
    }
    const jhw = hwKey(v.hardware), jr = road.journeys && road.journeys[jhw] ? journey.observe(road, p.text || "", jhw, { at: p.created_at, id: "x-" + p.post_id }) : null;
    if (jr && jr.confirms) { // a confirming post rewrites the SAME likely line and swaps its link: no second line
      const c = journey.confirmLine(road, jr.confirms, jr.text || v.text, p.url, `@${p.author.username}`);
      if (c) { if (c.entry.milestone) { c.entry.milestone.phase = "completed"; c.entry.complete = true; } merged.push({ box: road.categories.find((x) => x.id === c.box), entry: c.entry, merged: true, phase: null, accurate: true, tier: tiers.tierOf(p, v), post: p });
        return log(`X-first: journey confirmed ${jr.confirms} by @${p.author.username} ${p.post_id} → "${c.entry.text}"`); }
    }
    if (jr && jr.moveToTest) for (const mv of journey.moveLines(road, jr.moveToTest.ids, jr.moveToTest.to)) log(`X-first: journey moved ${mv.id} ${mv.from} → ${mv.to} (test evidenced, no push)`);
    const r = placePost(road, p, v, now, picks);
    if (v.journey_likely) r.entry.likely = true;
    if (v.journey) r.entry.journey_pin = true; // purpose.refile leaves journey-routed lines where the journey put them
    if (status && v.status && r.accurate !== false && r.tier <= 2 && !v.inferred && (!Number.isInteger(r.entry.flight) || r.entry.flight === road.flight)) r.st = status(r.box, v.status, p, r.entry); // unverified numbers never move a status
    if (milestone && v.event && phaseOf(v) === "completed" && r.accurate !== false && r.tier <= 2 && !v.inferred) milestone(v, p); // running per-vehicle summary (counts + dates)
    if (!r.st && r.accurate !== false && !v.inferred) { const want = logText_.rollupStatus(r.box, road); if (want === "done" && r.box.status !== "done") { r.st = { from: r.box.status, to: "done" }; r.box.status = "done"; log(`STATUS [${r.box.id}] ${r.st.from} → done (every Flight ${road.flight} vehicle completed)`); } }
    r.post = p; // the post itself (a merge keeps the older card, but the status line uses this post's own time)
    if (!r.merged) take(v);
    (r.merged ? merged : cards).push(r);
    log(`X-first: road/${v.stage} ${v.hardware || "-"} @${p.author.username} ${p.post_id} → ${r.merged ? `merged into ${r.entry.id}` : `new card ${r.entry.id}`}`);
  });
  return { cards, merged, news: newsItems, missions, stale: r0.stale || [], state: { sinceId: got.sinceId, seen: [...seen].slice(-500), pending: waiting.slice(0, MAX_PENDING), vcache }, review, calls: got.calls, read: got.read || 0, posts: got.posts || [] };
}

const isOfficial = (p) => OFFICIAL.has(String(p.author && p.author.username).toLowerCase());
module.exports = { fleetLine, prefilter, postHash, classifyWithSavers, HEDGED_DONE, hedgeGuard, rollbackStage, masseyStage, cryoDone, guardPost, MILESTONE_TYPES, PHASES, factsMatch, contextImage, milestoneKey, phaseOf, isOfficial, MISSION_TOPICS, runXFirst, fetchNewPosts, classifyPosts, classifyPrompt, placePost, bestMedia, postMedia, articleLead, readLinks, hwKey, xfQuery, XF_ACCOUNTS, CLASSIFY_SCHEMA, MERGE_MS };
