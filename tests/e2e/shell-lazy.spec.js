import { expect, test } from "@playwright/test";
import { expectGameReady } from "./game-ready.js";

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

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("echo-maze:first-light:v1", "seen");
  });
});

/**
 * Installs a deterministic gate that holds and aborts attempt 1 of a lazy
 * shell chunk URL, then allows subsequent retry chunk requests through.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} chunkPattern
 */
async function gateFirstChunkAttempt(page, chunkPattern) {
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
      await route.abort("failed");
      return;
    }
    await route.continue();
  });
  return {
    requested,
    urls,
    releaseAbort: () => releasePending?.()
  };
}

test("US-04.1 keeps lazy shell chunks out of initial Run boot", async ({ page }) => {
  /** @type {string[]} */
  const requestedUrls = [];
  page.on("request", (request) => {
    requestedUrls.push(request.url());
  });
  await page.goto("/?seed=SHELL-RUN-BOOT&level=trail-scout");
  await expectGameReady(page);
  const forbidden = requestedUrls.filter((url) =>
    /\/assets\/(daily-shell|quest-sync-shell|run-finish-shell|level-picker-shell)-/.test(url)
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
  await expect(page.locator("#event-ribbon")).toContainText("Loading Daily Shared Labyrinth");

  gate.releaseAbort();
  await expect(page.locator("#event-ribbon")).toContainText(
    "Daily Shared Labyrinth is unavailable. Try again."
  );
  await expect(page.locator("#daily-button")).not.toHaveAttribute("aria-busy", "true");
  await expect(page.locator("#daily-dialog")).not.toBeVisible();
  await expect(page.locator("#seed-value")).toHaveText(seedBefore ?? "");

  await page.locator("#daily-button").click();
  await expect(page.locator("#daily-dialog")).toBeVisible();
  expect(gate.urls).toHaveLength(2);
  expect(gate.urls[1]).not.toBe(gate.urls[0]);
});

test("US-04.2 US-04.3 delayed and aborted level-picker-shell preserves Run and opens on retry", async ({
  page
}) => {
  const gate = await gateFirstChunkAttempt(page, "**/assets/level-picker-shell-*.js*");
  await page.goto("/?seed=SHELL-PICKER-WAIT&level=trail-scout");
  await expectGameReady(page);
  const seedBefore = await page.locator("#seed-value").textContent();

  await page.locator("#new-run").click();
  await gate.requested;
  await expect(page.locator("#new-run")).toHaveAttribute("aria-busy", "true");
  await expect(page.locator("#event-ribbon")).toContainText("Loading Quest Level Picker");

  gate.releaseAbort();
  await expect(page.locator("#event-ribbon")).toContainText(
    "Quest Level Picker is unavailable. Try again."
  );
  await expect(page.locator("#new-run")).not.toHaveAttribute("aria-busy", "true");
  await expect(page.locator("#level-dialog")).not.toBeVisible();
  await expect(page.locator("#seed-value")).toHaveText(seedBefore ?? "");

  await page.locator("#new-run").click();
  await expect(page.locator("#level-dialog")).toBeVisible();
  expect(gate.urls).toHaveLength(2);
  expect(gate.urls[1]).not.toBe(gate.urls[0]);
});

test("US-04.3 aborted run-finish-shell recovers via Retry summary button", async ({ page }) => {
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
  /** @type {string[]} */
  const urls = [];
  await page.route("**/assets/run-finish-shell-*.js*", async (route) => {
    urls.push(route.request().url());
    if (urls.length === 1) {
      await route.abort("failed");
      return;
    }
    await route.continue();
  });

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

  await expect(page.locator("#event-ribbon")).toContainText(
    "Run summary is unavailable. Try again."
  );
  await expect(page.locator("#pause-run")).toHaveText("Retry summary");
  await expect(page.locator("#result-dialog")).not.toBeVisible();

  await page.locator("#pause-run").click();
  await expect(page.locator("#result-dialog")).toBeVisible();
  expect(urls).toHaveLength(2);
  expect(urls[1]).not.toBe(urls[0]);
});
