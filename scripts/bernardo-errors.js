"use strict";
/* health.json bernardo_errors (SPEC R12): { open, last_30d, items }. open = items with no fixture file on disk. */
const fs = require("fs"), path = require("path");
const FILE = path.join(__dirname, "..", "data", "bernardo-errors.json");
function summary(now = Date.now(), file = FILE, root = path.join(__dirname, "..")) {
  let j = { items: [] }; try { j = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* none yet */ }
  const items = (j.items || []).map((i) => ({ date: i.date, card: i.card, words: i.words, rule: i.rule, fixture: i.fixture }));
  const missing = items.filter((i) => !i.fixture || !fs.existsSync(path.join(root, i.fixture)));
  return { open: missing.length, last_30d: items.filter((i) => now - Date.parse(i.date) <= 30 * 86400000).length, items };
}
module.exports = { summary, FILE };
