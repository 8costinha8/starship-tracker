/* Offline: header page-title pill glow stays inside the rounded pill
   (tracker-2026-11-29-hdr-pill-glow).

   Bernardo, mid-review of the live app: "at the top there are two pages and the
   Starship flight log pill is red; its glow is overflowing outside the box and
   looks bad." The glow must be contained within the pill's bounds so it does
   not spill outside the box, and look polished.

   Rule (general, every page the sliding .hdr-pill is on — Flight Log and Road,
   including mid-swipe): any box-shadow on .hdr-pill is inset (a tighter inner
   glow). An outer shadow is clipped into a hard rectangle by the existing
   `.hdr { overflow: hidden; height: 64px }` and must not be used as the glow.
   Do not "fix" the spill by adding a rectangular clip. Do not break the pill
   slide/resize that is driven by --fp, or the 24 Nov press-state rule (press
   must not replace the title's positioning transform; feedback stays on the
   inner b/span).

   Static CSS checks. The 390/360/320 header sweep is
   /workspace/scripto/f16-hdr-pill-glow/shots.py (needs headless Chrome, so it
   is not in this runner).
   node scripts/test-hdr-pill-glow.js */
const fs = require("fs"), path = require("path");
const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
let fails = 0;
const ok = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fails++; };

ok(
  /at the top there are two pages and the Starship flight log pill is red; its glow is overflowing outside the box and looks bad/.test(fs.readFileSync(__filename, "utf8")),
  'test quotes Bernardo: "at the top there are two pages and the Starship flight log pill is red; its glow is overflowing outside the box and looks bad."'
);

const rules = [...app.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  sel: m[1].replace(/\/\*[\s\S]*?\*\//g, "").trim(),
  body: m[2],
}));

const hitsPill = (sel) => sel.split(",").some((s) => /(^|[\s>+~,])\.hdr-pill(?![\w-])/.test(s.trim()));
const pillRules = rules.filter((r) => hitsPill(r.sel));
ok(pillRules.length >= 2, `.hdr-pill rules exist (${pillRules.length})`);

const splitShadows = (value) => {
  const parts = [];
  let buf = "", depth = 0;
  for (const ch of value) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === "," && depth === 0) { parts.push(buf.trim()); buf = ""; }
    else buf += ch;
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
};

const outer = [];
const inset = [];
for (const r of pillRules) {
  const m = r.body.match(/(?:^|[;\s])box-shadow\s*:\s*([^;]+)/);
  if (!m) continue;
  const val = m[1].trim();
  if (!val || val === "none") continue;
  for (const sh of splitShadows(val)) {
    if (/\binset\b/.test(sh)) inset.push({ sel: r.sel, sh });
    else outer.push({ sel: r.sel, sh });
  }
}
ok(
  outer.length === 0,
  "no .hdr-pill box-shadow spills outside the rounded pill (every shadow is inset)" +
    (outer.length ? " — found outer: " + outer.map((x) => x.sh).join(" | ") : "")
);
ok(
  inset.length >= 1,
  "the header pill keeps a contained (inset) glow, not no glow at all" +
    (inset.length ? ` (${inset.length} inset shadow(s))` : "")
);
// The overflowing Energy overlay used a downward outer shadow that .hdr clipped into a hard box.
ok(
  !/box-shadow:\s*0\s+8px\s+22px\s+-8px\s+rgba\(255,\s*106,\s*61/.test(app),
  "the overflowing Energy overlay shadow (0 8px 22px -8px rgba(255,106,61,.7)) is gone"
);

// Do not "fix" the spill with a rectangular clip on the header or the pill.
const hdrRules = rules.filter((r) => r.sel.split(",").some((s) => /^\.hdr$/.test(s.trim()) || /^\.hdr\s/.test(s.trim()) === false && /(^|[\s,])\.hdr(?![\w-])$/.test(s.trim())));
const hdrSelf = rules.filter((r) => r.sel.split(",").some((s) => /^\.hdr$/.test(s.trim())));
ok(
  hdrSelf.some((r) => /overflow\s*:\s*hidden/.test(r.body) && /height\s*:\s*64px/.test(r.body)),
  ".hdr still has overflow: hidden and height: 64px (unchanged; not used as the glow clip)"
);
const clipOnHdrOrPill = rules.filter((r) => {
  const selHits = r.sel.split(",").some((s) => {
    const t = s.trim();
    return /^\.hdr$/.test(t) || /^\.hdr-pill$/.test(t) || /^\.hdr\s/.test(t);
  });
  return selHits && /clip-path\s*:/.test(r.body);
});
ok(clipOnHdrOrPill.length === 0, "no clip-path on .hdr / .hdr-pill (no hard rectangular clip of the glow)");

// Pill slide / resize with --fp must stay intact.
ok(
  /\.hdr-pill \{[\s\S]{0,600}width:\s*calc\(var\(--wa,\s*0px\) \+ \(var\(--wb,\s*0px\) - var\(--wa,\s*0px\)\) \* var\(--fp\)\)/.test(app),
  "pill width still interpolates with --fp"
);
ok(
  /\.hdr-pill \{[\s\S]{0,800}transform:\s*translate3d\(calc\(var\(--xa\) \+ \(var\(--xb\) - var\(--xa\)\) \* var\(--fp\)\)/.test(app),
  "pill slide still interpolates with --fp"
);
ok(
  /\.hdr-a \{ --act: calc\(1 - var\(--fp\)\)/.test(app) && /\.hdr-b \{ --act: var\(--fp\)/.test(app),
  "title --act is still driven by --fp (Flight Log at 0, Road at 1)"
);

// 24 Nov press-state rule: press must not replace the title's positioning transform.
const selfHit = (sel) => sel.split(",").some((s) => /\.hdr-p(?![\w-])(?![^\s>+~]*\s*[>+~\s]\s*[\w.*\[])/.test(s.trim()) && /:active|is-pressed|:hover|:focus/.test(s));
const badPress = rules.filter((r) => selfHit(r.sel) && /(^|[;\s])transform\s*:/.test(r.body));
ok(badPress.length === 0, "no press/hover/focus rule sets transform on .hdr-p itself" + (badPress.length ? " — found: " + badPress.map((r) => r.sel).join(" | ") : ""));
ok(
  /\.hdr-p:active > b, \.hdr-p:active > span \{ transform: scale\(\.92\)/.test(app) &&
    /\.hdr-p\.is-pressed > b, \.hdr-p\.is-pressed > span \{ transform: scale\(\.92\)/.test(app),
  "press feedback on the header titles stays on the inner b/span, both :active and .is-pressed"
);

console.log(fails ? `❌ ${fails} failed` : "✅ hdr-pill glow checks pass");
process.exit(fails ? 1 : 0);
