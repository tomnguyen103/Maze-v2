import { expect, test } from "@playwright/test";
import { expectGameReady, goToLevelStep } from "./game-ready.js";
import { installSignedInQuestPlayer } from "./signed-player.js";

const DEFEAT_SEED = "DEFEAT-RECORD";
const DEFEAT_KEYS = [
  "ArrowDown",
  "ArrowDown",
  "ArrowRight",
  "ArrowRight",
  "ArrowUp",
  "ArrowUp",
  "ArrowRight"
];
const REVIEWED_TEST_QUESTION = {
  id: "scout-foundation-0",
  prompt: "What is 4 + 3?",
  choices: [
    { id: "a", label: "6" },
    { id: "b", label: "7" },
    { id: "c", label: "8" }
  ],
  answerId: "b",
  hint: "Combine four objects with three more.",
  difficultyBand: "foundation",
  difficultyRank: 21,
  topicId: "arithmetic",
  learningObjectiveId: "scout-equal-groups",
  explanation: "Four plus three equals seven.",
  reviewedRevisionId: "database:scout-foundation-0:v1"
};
const CLOUD_PROGRESS = {
  version: 1,
  questId: "quest_cloud_sync_shell_123",
  levelId: "maze-master",
  labyrinthNumber: 4,
  completedLabyrinths: 3,
  usedMapFingerprints: [],
  usedQuestionIds: [],
  nextQuestionOrdinal: 0,
  complete: false
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("echo-maze:first-light:v1", "seen");
  });
});

/**
 * Installs a deterministic gate that holds attempt 1 of a chunk URL and either
 * aborts it or lets it continue when released.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} chunkPattern
 * @param {"abort" | "continue"} [firstOutcome]
 */
async function gateFirstChunkAttempt(
  page,
  chunkPattern,
  firstOutcome = "abort"
) {
  /** @type {string[]} */
  const urls = [];
  let releasePending = /** @type {(() => void) | null} */ (null);
  let notifyRequested = /** @type {(() => void) | null} */ (null);
  const requested = /** @type {Promise<void>} */ (
    new Promise((resolve) => {
      notifyRequested = () => resolve();
    })
  );
  await page.route(chunkPattern, async (route) => {
    urls.push(route.request().url());
    if (urls.length === 1) {
      await /** @type {Promise<void>} */ (
        new Promise((resolve) => {
          releasePending = () => resolve();
          notifyRequested?.();
        })
      );
      if (firstOutcome === "abort") {
        await route.abort("failed");
      } else {
        await route.continue();
      }
      return;
    }
    await route.continue();
  });
  return {
    requested,
    urls,
    release: () => releasePending?.()
  };
}

/** @param {import("@playwright/test").Page} page */
async function mockConflictContinuityController(page) {
  await page.route("**/assets/quest-continuity-controller-*.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `
        export function createQuestContinuityController({ onConflict }) {
          let emitted = false;
          return {
            setAuthenticated() {},
            queueBoundary() { return Promise.resolve(false); },
            queueTerminal() { return Promise.resolve(false); },
            retry() {
              if (!emitted) {
                emitted = true;
                onConflict({
                  local: {
                    ...${JSON.stringify(CLOUD_PROGRESS)},
                    questId: "quest_local_sync_shell_456"
                  },
                  cloud: {
                    progress: ${JSON.stringify(CLOUD_PROGRESS)},
                    revision: 2
                  }
                });
              }
              return Promise.resolve(true);
            },
            resolveConflict() { return Promise.resolve(true); }
          };
        }
      `
    })
  );
}

test("US-04.1 keeps lazy shell chunks out of initial Run boot", async ({
  page
}) => {
  /** @type {string[]} */
  const requestedUrls = [];
  page.on("request", (request) => {
    requestedUrls.push(request.url());
  });
  await page.goto("/?seed=SHELL-RUN-BOOT&level=trail-scout");
  await expectGameReady(page);
  const forbidden = requestedUrls.filter((url) =>
    /\/assets\/(daily-shell|quest-sync-shell|run-finish-shell|level-picker-shell|journal-workshop-shell|lifetime-shell|records-shell)-/.test(
      url
    )
  );
  expect(forbidden).toEqual([]);
});

test("US-04.2 US-04.3 delayed and aborted daily-shell preserves Run and opens on retry", async ({
  page
}) => {
  const gate = await gateFirstChunkAttempt(page, "**/assets/daily-shell-*.js*");
  await page.goto("/?seed=SHELL-DAILY-WAIT&level=trail-scout");
  await expectGameReady(page);
  const seedBefore = await page.locator("#seed-value").textContent();

  await page.locator("#daily-button").click();
  await gate.requested;
  await expect(page.locator("#daily-button")).toHaveAttribute("aria-busy", "true");
  await expect(page.locator("#event-ribbon")).toContainText(
    "Loading Daily Shared Labyrinth"
  );

  gate.release();
  await expect(page.locator("#event-ribbon")).toContainText(
    "Daily Shared Labyrinth is unavailable. Try again."
  );
  await expect(page.locator("#daily-button")).not.toHaveAttribute(
    "aria-busy",
    "true"
  );
  await expect(page.locator("#daily-dialog")).not.toBeVisible();
  await expect(page.locator("#seed-value")).toHaveText(seedBefore ?? "");

  await page.locator("#daily-button").click();
  await expect(page.locator("#daily-dialog")).toBeVisible();
  expect(gate.urls).toHaveLength(2);
  expect(gate.urls[1]).not.toBe(gate.urls[0]);
});

test("US-04.4 repeated #daily-button clicks during delayed load resume Run on close", async ({
  page
}) => {
  const gate = await gateFirstChunkAttempt(
    page,
    "**/assets/daily-shell-*.js*",
    "continue"
  );
  await page.goto("/?seed=SHELL-DAILY-REPEAT&level=trail-scout");
  await expectGameReady(page);
  await expect(page.locator("#run-state")).toHaveText("Exploring");

  await page.locator("#daily-button").click();
  await gate.requested;
  await page.locator("#daily-button").click();
  gate.release();

  await expect(page.locator("#daily-dialog")).toBeVisible();
  await expect(page.locator("#run-state")).toHaveText("Paused");
  await page.locator("#daily-close").click();
  await expect(page.locator("#daily-dialog")).not.toBeVisible();
  await expect(page.locator("#run-state")).toHaveText("Exploring");
  expect(gate.urls).toHaveLength(1);
});

test("US-04.2 US-04.3 delayed and aborted level-picker-shell preserves Run and opens on retry", async ({
  page
}) => {
  const gate = await gateFirstChunkAttempt(
    page,
    "**/assets/level-picker-shell-*.js*"
  );
  await page.goto("/?seed=SHELL-PICKER-WAIT&level=trail-scout");
  await expectGameReady(page);
  const seedBefore = await page.locator("#seed-value").textContent();

  await page.locator("#new-run").click();
  await gate.requested;
  await expect(page.locator("#new-run")).toHaveAttribute("aria-busy", "true");
  await expect(page.locator("#event-ribbon")).toContainText(
    "Loading Quest Level Picker"
  );

  gate.release();
  await expect(page.locator("#event-ribbon")).toContainText(
    "Quest Level Picker is unavailable. Try again."
  );
  await expect(page.locator("#new-run")).not.toHaveAttribute(
    "aria-busy",
    "true"
  );
  await expect(page.locator("#level-dialog")).not.toBeVisible();
  await expect(page.locator("#seed-value")).toHaveText(seedBefore ?? "");

  await page.locator("#new-run").click();
  await expect(page.locator("#level-dialog")).toBeVisible();
  expect(gate.urls).toHaveLength(2);
  expect(gate.urls[1]).not.toBe(gate.urls[0]);
});

test("US-04.2 US-04.3 delayed and aborted run-finish-shell persists outcome and recovers via Retry summary", async ({
  page
}) => {
  let served = 0;
  await page.route("**/api/question**", (route) => {
    served += 1;
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        question: {
          ...REVIEWED_TEST_QUESTION,
          id: `scout-foundation-${served}`,
          prompt: `What is ${served} + 3?`
        },
        source: "bundled"
      })
    });
  });
  const gate = await gateFirstChunkAttempt(
    page,
    "**/assets/run-finish-shell-*.js*"
  );

  await page.goto(`/?seed=${DEFEAT_SEED}&level=trail-scout`);
  await expectGameReady(page);
  await page.getByLabel(/Interactive maze/).focus();
  for (const key of DEFEAT_KEYS) {
    await page.keyboard.press(key);
    if (await page.locator("#challenge-dialog").isVisible()) {
      break;
    }
  }
  await expect(page.locator("#challenge-dialog")).toBeVisible();
  for (let i = 0; i < 3; i += 1) {
    await page.locator('[data-answer="a"]').click();
  }

  await gate.requested;
  await expect(page.locator("#event-ribbon")).toContainText(
    "Preparing Run summary…"
  );
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem("echo-maze:run-records:v1"))
    )
    .toContain(DEFEAT_SEED);
  gate.release();

  await expect(page.locator("#event-ribbon")).toContainText(
    "Run summary is unavailable. Try again."
  );
  await expect(page.locator("#pause-run")).toHaveText("Retry summary");
  await expect(page.locator("#result-dialog")).not.toBeVisible();

  await page.locator("#pause-run").click();
  await expect(page.locator("#result-dialog")).toBeVisible();
  await expect(page.locator("#result-seed")).toHaveText(DEFEAT_SEED);
  expect(gate.urls).toHaveLength(2);
  expect(gate.urls[1]).not.toBe(gate.urls[0]);
});

test("US-04.3 aborted quest-sync-shell preserves notice and opens conflict on online retry", async ({
  page
}) => {
  await installSignedInQuestPlayer(page);
  await mockConflictContinuityController(page);
  const gate = await gateFirstChunkAttempt(
    page,
    "**/assets/quest-sync-shell-*.js*"
  );

  await page.goto("/?seed=SHELL-SYNC-RETRY&level=trail-scout");
  await expectGameReady(page);
  await expect(page.locator("#player-name")).toHaveText("Moss Runner");

  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await gate.requested;
  gate.release();

  await expect(page.locator("#event-ribbon")).toContainText(
    "Cloud Quest sync is unavailable. Try again."
  );
  await expect(page.locator("#quest-conflict-dialog")).not.toBeVisible();

  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.locator("#quest-conflict-dialog")).toBeVisible();
  expect(gate.urls).toHaveLength(2);
  expect(gate.urls[1]).not.toBe(gate.urls[0]);
});

test("US-04.3 sign-out mid quest-sync-shell load discards stale conflict", async ({
  page
}) => {
  await installSignedInQuestPlayer(page);
  await mockConflictContinuityController(page);
  const gate = await gateFirstChunkAttempt(
    page,
    "**/assets/quest-sync-shell-*.js*",
    "continue"
  );

  await page.goto("/?seed=SHELL-SYNC-SIGNOUT&level=trail-scout");
  await expectGameReady(page);
  await expect(page.locator("#player-name")).toHaveText("Moss Runner");

  const syncChunkSettled = page.waitForResponse((response) =>
    /\/assets\/quest-sync-shell-.*\.js/.test(response.url())
  );
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await gate.requested;
  await page.evaluate(() => {
    const signOut = document.getElementById("player-sign-out");
    if (!(signOut instanceof HTMLButtonElement)) {
      throw new Error("Expected the signed-in Player sign-out button.");
    }
    signOut.click();
  });
  await expect(page.locator("#player-name")).not.toHaveText("Moss Runner");
  gate.release();
  await syncChunkSettled;
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
  );

  await expect(page.locator("#quest-conflict-dialog")).toBeHidden();
  expect(gate.urls).toHaveLength(1);
});

test("US-04.2 US-04.3 delayed and aborted journal-workshop-shell preserves Run and opens on retry", async ({
  page
}) => {
  const gate = await gateFirstChunkAttempt(
    page,
    "**/assets/journal-workshop-shell-*.js*"
  );

  await page.goto("/?seed=JOURNAL-RETRY");
  await expectGameReady(page);
  await expect(page.locator("#run-state")).toHaveText("Exploring");
  const seedBefore = await page.locator("#seed-value").textContent();

  const journalButton = page.locator("#journal-button");
  await journalButton.click();

  await gate.requested;
  await expect(journalButton).toHaveAttribute("aria-busy", "true");
  await expect(page.locator("#event-ribbon")).toContainText(
    "Loading Lantern Journal"
  );

  gate.release();
  await expect(journalButton).not.toHaveAttribute("aria-busy", "true");
  await expect(page.locator("#event-ribbon")).toContainText(
    "Lantern Journal is unavailable. Try again."
  );
  await expect(page.locator("#journal-dialog")).toBeHidden();
  await expect(page.locator("#run-state")).toHaveText("Exploring");
  await expect(page.locator("#seed-value")).toHaveText(seedBefore ?? "");

  await journalButton.click();
  await expect(page.locator("#journal-dialog")).toBeVisible();
  expect(gate.urls).toHaveLength(2);
  expect(gate.urls[1]).not.toBe(gate.urls[0]);
});

test("US-04.2 US-04.3 delayed and aborted records-shell preserves Run and opens on retry", async ({
  page
}) => {
  const gate = await gateFirstChunkAttempt(
    page,
    "**/assets/records-shell-*.js*"
  );

  await page.goto("/?seed=RECORDS-SHELL-RETRY");
  await expectGameReady(page);
  await expect(page.locator("#run-state")).toHaveText("Exploring");
  const seedBefore = await page.locator("#seed-value").textContent();

  const recordsButton = page.locator("#records-button");
  await recordsButton.click();

  await gate.requested;
  await expect(recordsButton).toHaveAttribute("aria-busy", "true");
  await expect(page.locator("#event-ribbon")).toContainText("Loading Records");

  gate.release();
  await expect(recordsButton).not.toHaveAttribute("aria-busy", "true");
  await expect(page.locator("#event-ribbon")).toContainText(
    "Records is unavailable. Try again."
  );
  await expect(page.locator("#records-dialog")).toBeHidden();
  await expect(page.locator("#run-state")).toHaveText("Exploring");
  await expect(page.locator("#seed-value")).toHaveText(seedBefore ?? "");

  await recordsButton.click();
  await expect(page.locator("#records-dialog")).toBeVisible();
  expect(gate.urls).toHaveLength(2);
  expect(gate.urls[1]).not.toBe(gate.urls[0]);
});

test("US-04.2 US-04.3 delayed and aborted lifetime-shell preserves Run and opens on retry", async ({
  page
}) => {
  await installSignedInQuestPlayer(page);
  const gate = await gateFirstChunkAttempt(
    page,
    "**/assets/lifetime-shell-*.js*"
  );

  await page.goto("/?seed=LIFETIME-SHELL-RETRY&level=trail-scout");
  await expectGameReady(page);
  const seedBefore = await page.locator("#seed-value").textContent();

  await page.evaluate(() => {
    const deps = Reflect.get(window, "__echoMazePlayerDependencies");
    if (!deps?.client) {
      throw new Error("Expected signed-in player client dependencies.");
    }
    deps.client.getRunAccessConfig = async () => ({
      enforcementEnabled: true,
      guestDemoEnforcementEnabled: false
    });
    deps.client.getRunAccess = async () => ({
      state: "free",
      freeRunsRemaining: 0
    });
    deps.client.authorizeRun = async () => ({
      allowed: false,
      state: "free",
      freeRunsRemaining: 0
    });
  });

  await page.locator("#new-run").click();
  await goToLevelStep(page, 3);
  await page.locator('[data-level="trail-scout"]').click();

  await gate.requested;
  await expect(page.locator("#event-ribbon")).toContainText(
    "Loading Lifetime Membership"
  );

  gate.release();
  await expect(page.locator("#event-ribbon")).toContainText(
    "Lifetime Membership is unavailable. Try again."
  );
  await expect(page.locator("#lifetime-dialog")).toBeHidden();
  await expect(page.locator("#seed-value")).toHaveText(seedBefore ?? "");

  await page.locator('[data-level="trail-scout"]').click();
  await expect(page.locator("#lifetime-dialog")).toBeVisible();
  expect(gate.urls).toHaveLength(2);
  expect(gate.urls[1]).not.toBe(gate.urls[0]);
});

test("US-04.3 aborted lifetime-shell halts Run entry on membership return URL", async ({
  page
}) => {
  const gate = await gateFirstChunkAttempt(
    page,
    "**/assets/lifetime-shell-*.js*"
  );

  await page.goto("/play?membership=open");
  await gate.requested;
  gate.release();
  await expectGameReady(page);

  await expect(page.locator("#event-ribbon")).toContainText(
    "Lifetime Membership is unavailable. Try again; no Run was used."
  );
  await expect(page.locator("#first-light-dialog")).toBeHidden();
  await expect(page.locator("#level-dialog")).toBeHidden();
  expect(gate.urls).toHaveLength(1);
});
