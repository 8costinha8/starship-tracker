# Pinned road, fleet, and review sources

Source commit: `bc6b1931f41ab82cdc71cc31cf93057252af2f5f` (2026-12-04 04:45:54 +0000, "Auto: Road to Flight 16 — 1 update(s)").

Copies of `road.json`, `data/vehicles.json`, and `data/review-sources.json` at that commit. Newest commit on main where the current Flight 16 review checks, the Page 2 flight-template checks, and the trip-live checks all pass, including an idempotent `road.review` of 22 pills, static latest "Booster 23 preparing for static fire.", and Booster 24's single cryo card.

Used by `tests/test-f16-review.js`, `tests/test-f16-review-default.js`, `tests/test-flight-template.js`, and `tests/test-trip-live.js`.
