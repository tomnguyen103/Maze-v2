import { expect, test } from "@playwright/test";
import { expectGameReady, goToLevelStep } from "./game-ready.js";
import { utcDateKey } from "../../src/game/daily-labyrinth.js";

const CONFIG_KEY = "echo-maze:access-config:v1";
const LOCATOR_KEY = "echo-maze:active-run:v1";

/**
 * Answers `/api/access/config` with the given ruleset generation.
 *
 * @param {import("@playwright/test").Page} page
 * @param {1 | 2} rulesetGeneration
 * @param {{ dailyVersion?: 1 | 2, dailyDate?: string }} [daily]
 */
async function mockAccessConfig(page, rulesetGeneration, daily = {}) {
  const config = {
    enforcementEnabled: false,
    guestDemoEnforcementEnabled: false,
    rulesetGeneration,
    dailyVersion: daily.dailyVersion ?? 1,
    dailyDate: daily.dailyDate ?? utcDateKey()
  };
  let reads = 0;
  await page.route("**/api/access/config", (route) => {
    reads += 1;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(config)
    });
  });
  return { reads: () => reads };
}

/** @param {import("@playwright/test").Page} page */
function readLocator(page) {
  return page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? "null"),
    LOCATOR_KEY
  );
}

/** @param {import("@playwright/test").Page} page */
async function startTrailScoutFromPicker(page) {
  await page.goto("/play");
  await expectGameReady(page);
  await page.getByRole("button", { name: "Skip to Quest" }).click();
  await goToLevelStep(page, 3);
  await page.getByRole("button", { name: /Trail Scout/ }).click();
  await expect(page.locator("#seed-value")).not.toHaveText("");
}

test("a new Run starts on the successor revision while Offer is on", async ({
  page
}) => {
  await mockAccessConfig(page, 2);
  await startTrailScoutFromPicker(page);
  await expect.poll(() => readLocator(page)).toMatchObject({
    rulesetRevision: "echo-hush-v2"
  });
  await expect(page.locator("#event-ribbon")).not.toContainText(
    "current rules"
  );
});

test("a new Run stays on generation 1 while Offer is off", async ({ page }) => {
  await mockAccessConfig(page, 1);
  await startTrailScoutFromPicker(page);
  await expect.poll(() => readLocator(page)).toMatchObject({
    rulesetRevision: "echo-hush-v1"
  });
});

test("a stale Daily date refreshes the config before the Daily starts", async ({
  page
}) => {
  await page.addInitScript(
    ({ key }) => {
      localStorage.setItem(
        key,
        JSON.stringify({
          rulesetGeneration: 2,
          dailyVersion: 2,
          dailyDate: "2020-01-01"
        })
      );
    },
    { key: CONFIG_KEY }
  );
  await page.addInitScript(() => {
    localStorage.setItem("echo-maze:first-light:v1", "seen");
    localStorage.setItem(
      "echo-maze:quest-progress:v1",
      JSON.stringify({
        version: 1,
        levelId: "maze-master",
        labyrinthNumber: 7,
        completedLabyrinths: 6,
        usedMapFingerprints: ["111/101/111"],
        usedQuestionIds: ["master-developing-6"],
        nextQuestionOrdinal: 7,
        complete: false
      })
    );
    localStorage.setItem(
      "echo-maze:active-run:v1",
      JSON.stringify({
        version: 1,
        seed: "STONE-VAULT-07",
        levelId: "maze-master",
        labyrinthNumber: 6
      })
    );
  });
  await mockAccessConfig(page, 2, { dailyVersion: 1 });
  await page.goto("/play");
  await expectGameReady(page);
  await page.getByRole("button", { name: "Daily", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Daily Shared Labyrinth" })
    .getByRole("button", { name: "Start today’s Daily" })
    .click();
  await expect
    .poll(() =>
      page.evaluate((key) => {
        const stored = JSON.parse(localStorage.getItem(key) ?? "null");
        return stored?.dailyDate ?? null;
      }, CONFIG_KEY)
    )
    .toBe(utcDateKey());
  await expect(page).toHaveURL(new RegExp(`daily=${utcDateKey()}`));
});

test("a stored successor Run resumes into Trail Compass while Offer is off", async ({
  page
}) => {
  await mockAccessConfig(page, 1);
  await page.addInitScript(() => {
    localStorage.setItem("echo-maze:first-light:v1", "seen");
    if (sessionStorage.getItem("successor-seeded") === "true") return;
    sessionStorage.setItem("successor-seeded", "true");
    localStorage.setItem(
      "echo-maze:explorer-access-settings:v1",
      JSON.stringify({
        version: 2,
        highContrast: false,
        largeMarks: false,
        readerFriendlyQuestions: false,
        reducedEffects: false,
        trailCompassEnabled: true,
        narrationPace: "standard"
      })
    );
    localStorage.setItem(
      "echo-maze:quest-progress:v1",
      JSON.stringify({
        version: 1,
        levelId: "trail-scout",
        labyrinthNumber: 1,
        completedLabyrinths: 0,
        usedMapFingerprints: [],
        usedQuestionIds: [],
        nextQuestionOrdinal: 0,
        complete: false
      })
    );
    localStorage.setItem(
      "echo-maze:active-run:v1",
      JSON.stringify({
        version: 3,
        runId: "successor_resume_001",
        pending: false,
        seed: "SUCCESSOR-RESUME",
        levelId: "trail-scout",
        labyrinthNumber: 1,
        atlasRegionId: "foundation",
        rulesetRevision: "echo-hush-v2"
      })
    );
  });
  await page.goto("/play");
  await expectGameReady(page);
  await expect(page.locator("#seed-value")).toHaveText("SUCCESSOR-RESUME");
  await expect(page.locator("#trail-compass")).toBeVisible();
  expect(await readLocator(page)).toMatchObject({
    rulesetRevision: "echo-hush-v2"
  });
});

const SUCCESSOR_LINK =
  "seed=SUCCESSOR-LINK&level=trail-scout&labyrinth=1&region=foundation&rules=echo-hush-v2";

test("a seed link to a successor adjusts to generation 1 while Offer is off", async ({
  page
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("echo-maze:first-light:v1", "seen");
  });
  await mockAccessConfig(page, 1);
  await page.goto(`/?${SUCCESSOR_LINK}`);
  await expectGameReady(page);
  await expect(page.locator("#event-ribbon")).toContainText(
    "adjusted to a safe Labyrinth"
  );
  await expect.poll(() => readLocator(page)).toMatchObject({
    rulesetRevision: "echo-hush-v1"
  });
});

test("an Echo Postcard link to a successor adjusts to generation 1 while Offer is off", async ({
  page
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("echo-maze:first-light:v1", "seen");
  });
  await mockAccessConfig(page, 1);
  await page.goto(`/play?postcard=1&${SUCCESSOR_LINK}`);
  await expectGameReady(page);
  await expect(page.locator("#event-ribbon")).toContainText(
    "Echo Postcard opened"
  );
  await expect.poll(() => readLocator(page)).toMatchObject({
    rulesetRevision: "echo-hush-v1"
  });
});

test("a seed link to a successor keeps its revision while Offer is on", async ({
  page
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("echo-maze:first-light:v1", "seen");
  });
  await mockAccessConfig(page, 2);
  await page.goto(`/?${SUCCESSOR_LINK}`);
  await expectGameReady(page);
  await expect.poll(() => readLocator(page)).toMatchObject({
    rulesetRevision: "echo-hush-v2"
  });
  await expect(page.locator("#event-ribbon")).not.toContainText(
    "adjusted to a safe Labyrinth"
  );
});

test("a successor link with a seed the engine refuses starts a fresh Run with the notice", async ({
  page
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("echo-maze:first-light:v1", "seen");
  });
  await mockAccessConfig(page, 2);
  await page.goto(
    "/?seed=a--b&level=trail-scout&labyrinth=1&region=foundation&rules=echo-hush-v2"
  );
  await expectGameReady(page);
  await expect(page.locator("#event-ribbon")).toContainText(
    "adjusted to a safe Labyrinth"
  );
  await expect.poll(() => readLocator(page)).toMatchObject({
    rulesetRevision: "echo-hush-v2"
  });
  expect((await readLocator(page)).seed).toMatch(/^[A-Z0-9]+(-[A-Z0-9]+)*$/);
});
