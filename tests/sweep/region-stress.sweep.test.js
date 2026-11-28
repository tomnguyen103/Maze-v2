import { it } from "vitest";
import { REGION_STRESS, stressRegion } from "./region-stress-helpers.js";

// The full 2,000-seed loops. `npm run sweep` runs them; the gate runs a
// sample of the same cases in tests/game-session.test.js.
const SEEDS = 2_000;

for (const [kind, { title }] of Object.entries(REGION_STRESS)) {
  it(
    `${title} across ${SEEDS} seeds`,
    () => stressRegion(/** @type {keyof typeof REGION_STRESS} */ (kind), SEEDS),
    300_000
  );
}
