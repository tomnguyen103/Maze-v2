import { expect, test } from "@playwright/test";
import { expectGameReady, goToLevelStep } from "./game-ready.js";
import { installSignedInQuestPlayer } from "./signed-player.js";
import { loadEnv } from "vite";
import { getFirstLightQuestion } from "../../src/game/first-light.js";

const hasClerkPublishableKey = Boolean(
  loadEnv("production", process.cwd(), "VITE_CLERK_").VITE_CLERK_PUBLISHABLE_KEY
);

test("keeps root as a non-running Echo Maze introduction", async ({ page }) => {
  /** @type {string[]} */
  const gameEntrypointRequests = [];
  page.on("request", (request) => {
    if (/^\/(?:assets\/main-[^/]+\.js|src\/main\.js)$/.test(new URL(request.url()).pathname)) {
      gameEntrypointRequests.push(request.url());
    }
  });

  await page.goto("/");

  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { name: "Echo Maze" })
  ).toBeVisible();
  await expect(page.locator("#maze-canvas")).toHaveCount(0);
  expect(gameEntrypointRequests).toEqual([]);
});

test("offers Continue Quest once stored progress validates", async ({
  page
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("echo-maze:quest-progress:v1", JSON.stringify({
      version: 1,
      questId: "quest_landing_resume",
      levelId: "trail-scout",
      labyrinthNumber: 4,
      completedLabyrinths: 3,
      usedMapFingerprints: ["map-a"],
      usedQuestionIds: ["question-a"],
      nextQuestionOrdinal: 1,
      complete: false
    }));
  });

  await page.goto("/");

  await expect(
    page.getByRole("link", { name: "Continue Quest" })
  ).toBeEnabled();
  await expect(page.locator("#maze-canvas")).toHaveCount(0);
});

test("keeps Enter the Maze when stored Quest progress is already complete (B-77)", async ({
  page
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("echo-maze:quest-progress:v1", JSON.stringify({
      version: 1,
      questId: "quest_landing_complete",
      levelId: "trail-scout",
      labyrinthNumber: 20,
      completedLabyrinths: 20,
      usedMapFingerprints: ["map-a"],
      usedQuestionIds: ["question-a"],
      nextQuestionOrdinal: 1,
      complete: true
    }));
  });

  await page.goto("/");

  await expect(
    page.getByRole("link", { name: "Enter the Maze" })
  ).toBeEnabled();
  await expect(
    page.getByRole("link", { name: "Continue Quest" })
  ).toHaveCount(0);
});

test("keeps guest entry available beside sign in", async ({ page }) => {
  await page.goto("/");

  const accountControl = page.locator("#landing-sign-in");
  await expect(accountControl).toBeVisible();
  await expect
    .poll(
      async () => {
        if (
          (await accountControl.isEnabled()) &&
          (await accountControl.textContent()) === "Sign in"
        ) {
          return "ready";
        }
        return (await accountControl.textContent()) === "Sign-in unavailable"
          ? "unavailable"
          : "loading";
      },
      { timeout: 10_000 }
    )
    .toMatch(/ready|unavailable/);
  if (!hasClerkPublishableKey) {
    await expect(accountControl).toHaveText("Sign-in unavailable");
    await expect(accountControl).toBeDisabled();
  }
  await expect(page.getByRole("link", { name: "Enter the Maze" })).toBeEnabled();
});

test("explains free and optional lifetime access below the game-first hero", async ({
  page
}) => {
  await page.goto("/");

  const hero = page.locator(".landing-hero");
  const accountSection = page.getByRole("region", { name: "Play your way" });

  await expect(hero.locator(".landing-hero__price")).toContainText(
    "$5.99 USD once, bought by an adult"
  );
  await expect(accountSection).toContainText("one Guest Run");
  await expect(accountSection).toContainText("three more Runs");
  await expect(accountSection).toContainText("$5.99 USD once");
  await expect(accountSection).toContainText("No subscription or renewal");
  await expect(accountSection).toContainText("Same fair Warden rules");
  await expect(accountSection).toContainText("Ask a parent or grown-up");
});

test("US-03.1 and US-03.2 show the crop, price and action at desktop and 390 by 844", async ({
  page
}) => {
  for (const size of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 }
  ]) {
    await page.setViewportSize(size);
    await page.goto("/");

    const hero = page.locator(".landing-hero");
    const crop = hero.locator(".landing-hero__frame img:visible");
    await expect(crop).toHaveAttribute("alt", /.{20,}/);
    await expect
      .poll(() => crop.evaluate((image) => /** @type {HTMLImageElement} */ (image).naturalWidth))
      .toBe(640);
    await expect(hero.locator(".landing-hero__price")).toContainText("$5.99");

    const action = await page.locator("#landing-primary-action").boundingBox();
    expect(action?.height ?? 0).toBeGreaterThanOrEqual(40);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  }
});

test("opens the maintained Clerk SignIn dialog when configured", async ({
  page
}, testInfo) => {
  test.skip(Boolean(testInfo.project.use.isMobile), "One configured browser check per desktop engine is sufficient.");
  test.skip(!hasClerkPublishableKey, "Clerk is not configured for this browser run.");
  await page.goto("/");
  const signIn = page.locator("#landing-sign-in");

  // A non-throwing poll: a Clerk development instance that hangs (or throttles)
  // leaves the control on "loading" forever, and that external outage must
  // reach the skip below, not fail the gate.
  await expect
    .poll(
      async () =>
        (await signIn.isEnabled()) ||
        (await signIn.textContent()) === "Sign-in unavailable",
      { timeout: 10_000 }
    )
    .toBe(true)
    .catch(() => false);
  test.skip(
    !(await signIn.isEnabled()),
    "Clerk could not initialize during this browser run."
  );
  // Clerk renders the modal's content from remotely loaded @clerk/ui chunks.
  // When that optional download fails (the same failure game.spec's console
  // filter already tolerates), the dialog shell mounts but never becomes
  // visible — an external-service outage, not a regression, so it skips the
  // same way the two Clerk-availability guards above do.
  let clerkUiUnavailable = false;
  page.on("requestfailed", (request) => {
    if (request.url().includes(".clerk.accounts.dev/npm/@clerk/ui@")) {
      clerkUiUnavailable = true;
    }
  });
  await signIn.click();

  const dialog = page.getByRole("dialog");
  // A silent hang (no failed request, nothing rendered) is indistinguishable
  // from Clerk throttling its development instance, so an exhausted deadline
  // skips exactly like the detectable failures above rather than failing the
  // gate on an external outage.
  await expect
    .poll(async () => (await dialog.isVisible()) || clerkUiUnavailable, {
      timeout: 20_000
    })
    .toBe(true)
    .catch(() => false);
  test.skip(
    !(await dialog.isVisible()),
    "Clerk UI could not load during this browser run."
  );
  await expect(page.getByLabel(/Email address/i)).toBeVisible({
    timeout: 15000
  });
});

test("starts normal gameplay at a clean play route", async ({ page }) => {
  await page.goto("/play");

  await expect(page.getByLabel(/Interactive maze/)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/play");
  expect(new URL(page.url()).search).toBe("");
});

test("US-03.1 keeps the First Light offer after Not now on the owner link", async ({
  page
}) => {
  await page.goto("/play?membership=open");
  await expectGameReady(page);

  await page.getByRole("button", { name: "Not now" }).click();
  await expect(
    page.getByRole("dialog", { name: "Your First Light" })
  ).toBeVisible();
});

test("completes First Light without writing product progress", async ({
  page
}) => {
  /** @type {string[]} */
  const questionRequests = [];
  /** @type {string[]} */
  const productWriteRequests = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/question") {
      questionRequests.push(request.url());
    }
    if (
      url.pathname.startsWith("/api/") &&
      !["GET", "HEAD", "OPTIONS"].includes(request.method())
    ) {
      productWriteRequests.push(`${request.method()} ${url.pathname}`);
    }
  });

  await page.clock.install();
  await page.goto("/play");
  await expectGameReady(page);

  const offer = page.getByRole("dialog", { name: "Your First Light" });
  await expect(offer).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Start First Light" })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Skip to Quest" })
  ).toBeVisible();
  await expect(page.locator("#first-light-title")).toBeFocused();

  await page.getByRole("button", { name: "Start First Light" }).click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-run-mode",
    "first-light"
  );
  await expect(page.locator("body")).toHaveAttribute("data-region-theme", "");
  await expect(page.locator("#warden-guild")).toHaveText(
    "Universal Warden marks"
  );
  await expect(page.locator("#maze-canvas")).toBeFocused();
  await expect(page.locator("#pulse-action")).toBeHidden();

  for (let step = 0; step < 4; step += 1) {
    await page.keyboard.press("ArrowDown");
  }
  await expect(page.locator("#echo-count")).toHaveText("1 / 1");
  await expect(page.locator("#live-region")).toContainText(
    "Final Echo recovered"
  );
  await expect(page.locator("#live-region")).not.toContainText("score");

  await page.keyboard.press("ArrowDown");
  const challenge = page.getByRole("dialog", {
    name: "A Warden blocks the path."
  });
  await expect(challenge).toBeVisible();
  await expect(page.locator("#challenge-question")).toContainText(
    "Ari carries 4 acorns"
  );
  await expect(page.getByRole("button", { name: "Show Hint" })).toBeFocused();
  await expect(page.locator(".challenge-choice")).toHaveCount(0);
  await expect(page.locator("#skip-question")).toBeHidden();
  const challengeTime = await page.locator("#time-value").textContent();
  await page.clock.runFor(1100);
  await expect(page.locator("#time-value")).toHaveText(challengeTime ?? "");
  await page.getByRole("button", { name: "Show Hint" }).click();
  await expect(page.locator("#question-hint")).toHaveText(
    "Start with the whole group, then count back."
  );
  await expect(page.locator(".challenge-choice")).toHaveCount(3);
  await page.locator('[data-answer="c"]').click();
  await expect(challenge).not.toBeVisible();

  await page.keyboard.press("ArrowDown");
  for (let step = 0; step < 6; step += 1) {
    await page.keyboard.press("ArrowRight");
  }

  const result = page.getByRole("dialog", {
    name: "First Light complete."
  });
  await expect(result).toBeVisible();
  await expect(page.locator("#result-title")).toBeFocused();
  await expect(page.locator("#live-region")).toContainText(
    "First Light complete"
  );
  // First Light has no Atlas summary: the hidden box must not render.
  await expect(page.locator("#result-atlas")).toBeHidden();
  await expect(page.locator("#result-dialog")).toHaveAttribute(
    "data-result-state",
    "gate"
  );
  await expect(page.locator("#result-echoes")).toHaveText(/^\d+ of \d+$/);
  await expect(page.locator("#result-play-seed")).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Choose Quest Level" })
  ).toBeVisible();
  expect(questionRequests).toEqual([]);
  expect(productWriteRequests).toEqual([]);
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(localStorage)
          .filter((key) => key.startsWith("echo-maze:"))
          .sort()
      )
    )
    .toEqual(["echo-maze:first-light:v1"]);

  await page.getByRole("button", { name: "Choose Quest Level" }).click();
  await expect(
    page.getByRole("dialog", { name: "Choose your Intention" })
  ).toBeVisible();
  await expect(page.locator("#seed-value")).toHaveText("FIRST-LIGHT-56");
  await page.getByRole("button", { name: "Replay First Light" }).click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-run-mode",
    "first-light"
  );
  await expect(page.locator("#maze-canvas")).toBeFocused();
});

test("offers First Light again after an unfinished attempt is abandoned", async ({
  page
}) => {
  await page.goto("/play");
  await expectGameReady(page);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(
    page.getByRole("dialog", { name: "Your First Light" })
  ).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Choose which Quest to keep" })
  ).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate(() =>
        localStorage.getItem("echo-maze:quest-progress:v1")
      )
    )
    .toBeNull();

  await page.getByRole("button", { name: "Start First Light" }).click();
  await page.keyboard.press("ArrowDown");

  await expect
    .poll(() =>
      page.evaluate(() =>
        localStorage.getItem("echo-maze:first-light:v1")
      )
    )
    .toBeNull();

  await page.reload();
  await expectGameReady(page);
  await expect(
    page.getByRole("dialog", { name: "Your First Light" })
  ).toBeVisible();
});

test("scrubs prior Challenge history on sign out without loading Campfire Resume", async ({
  page
}) => {
  await installSignedInQuestPlayer(page);
  await page.addInitScript(() => {
    localStorage.setItem(
      "echo-maze:active-run-recovery:v1",
      JSON.stringify({
        acceptedQuestion: "private reviewed Question",
        selectedOptionId: "b"
      })
    );
  });
  let recoveryChunkRequests = 0;
  await page.route(
    "**/assets/active-run-recovery-*.js",
    async (route) => {
      recoveryChunkRequests += 1;
      await route.abort();
    }
  );

  await page.goto("/play");
  await expectGameReady(page);
  await expect(page.locator("#player-name")).toHaveText("Moss Runner");
  await page.getByRole("button", { name: "Start First Light" }).click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-run-mode",
    "first-light"
  );
  expect(recoveryChunkRequests).toBe(0);
  expect(
    await page.evaluate(() =>
      localStorage.getItem("echo-maze:active-run-recovery:v1")
    )
  ).toContain("private reviewed Question");

  await page.evaluate(() => {
    const signOut = document.getElementById("player-sign-out");
    if (!(signOut instanceof HTMLButtonElement)) {
      throw new Error("Expected the signed-in Player control.");
    }
    signOut.click();
  });

  await expect
    .poll(() =>
      page.evaluate(() =>
        localStorage.getItem("echo-maze:active-run-recovery:v1")
      )
    )
    .toBeNull();
  expect(recoveryChunkRequests).toBe(0);
  await expect(page.locator("body")).toHaveAttribute(
    "data-run-mode",
    "first-light"
  );
});

test("warns when sign out cannot scrub the prior Quest checkpoint", async ({
  page
}) => {
  await installSignedInQuestPlayer(page);
  await page.addInitScript(() => {
    localStorage.setItem(
      "echo-maze:active-run-recovery:v1",
      JSON.stringify({
        acceptedQuestion: "private reviewed Question",
        selectedOptionId: "b"
      })
    );
    Storage.prototype.removeItem = () => {
      throw new DOMException("Deletion denied.", "SecurityError");
    };
    Storage.prototype.setItem = () => {
      throw new DOMException("Overwrite denied.", "SecurityError");
    };
  });

  await page.goto("/play");
  await expectGameReady(page);
  await expect(page.locator("#player-name")).toHaveText("Moss Runner");

  await page.evaluate(() => {
    const signOut = document.getElementById("player-sign-out");
    if (!(signOut instanceof HTMLButtonElement)) {
      throw new Error("Expected the signed-in Player control.");
    }
    signOut.click();
  });

  await expect(page.locator("#live-region")).toContainText(
    "could not erase the old Quest checkpoint"
  );
  await expect(page.locator("#live-region")).toContainText(
    "Clear this site's data before another player uses this device"
  );
  expect(
    await page.evaluate(() =>
      localStorage.getItem("echo-maze:active-run-recovery:v1")
    )
  ).toContain("private reviewed Question");
});

test("defeats and freely retries First Light through touch controls", async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.use.isMobile,
    "The dedicated touch journey runs in the mobile browser."
  );
  /** @type {string[]} */
  const productWriteRequests = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.pathname.startsWith("/api/") &&
      !["GET", "HEAD", "OPTIONS"].includes(request.method())
    ) {
      productWriteRequests.push(`${request.method()} ${url.pathname}`);
    }
  });

  await page.goto("/play");
  await expectGameReady(page);
  await page.getByRole("button", { name: "Start First Light" }).click();

  const moveDown = page.getByRole("button", { name: "Move down" });
  for (let step = 0; step < 5; step += 1) {
    await moveDown.click();
  }

  const challenge = page.getByRole("dialog", {
    name: "A Warden blocks the path."
  });
  await expect(challenge).toBeVisible();

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const question = getFirstLightQuestion({ wardenId: 0, attempt });
    const wrongAnswer = question.choices.find(
      (choice) => choice.id !== question.answerId
    );
    if (!wrongAnswer) {
      throw new Error("First Light needs one reviewed wrong answer.");
    }
    await expect(page.getByRole("button", { name: "Show Hint" })).toBeFocused();
    await page.getByRole("button", { name: "Show Hint" }).click();
    await page.locator(`[data-answer="${wrongAnswer.id}"]`).click();
    if (attempt < 2) {
      await expect(page.locator("#challenge-question")).not.toHaveText(
        question.prompt
      );
    }
  }

  const result = page.getByRole("dialog", {
    name: "Your First Light can begin again."
  });
  await expect(result).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Retry First Light" })
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        localStorage.getItem("echo-maze:first-light:v1")
      )
    )
    .toBeNull();
  await expect
    .poll(() =>
      page.evaluate(() =>
        localStorage.getItem("echo-maze:active-run-recovery:v1")
      )
    )
    .toBeNull();
  expect(productWriteRequests).toEqual([]);

  await page.getByRole("button", { name: "Retry First Light" }).click();
  await expect(page.locator("#vitality-count")).toHaveText("3 / 3");
  await expect(page.locator("#moves-value")).toHaveText("000");
  await expect(page.locator("#maze-canvas")).toBeFocused();
  expect(
    await page.evaluate(() =>
      localStorage.getItem("echo-maze:active-run-recovery:v1")
    )
  ).toBeNull();
});

test("defers incoming Cloud Quest progress until First Light is over", async ({
  page
}) => {
  const cloudProgress = {
    version: 1,
    questId: "quest_cloud_first_light_123",
    levelId: "maze-master",
    labyrinthNumber: 7,
    completedLabyrinths: 6,
    usedMapFingerprints: [],
    usedQuestionIds: [],
    nextQuestionOrdinal: 0,
    complete: false
  };
  await page.route(
    "**/assets/quest-continuity-controller-*.js",
    async (route) => {
      await route.fulfill({
        contentType: "text/javascript",
        body: `
          export function createQuestContinuityController({
            onConflict,
            onProgress
          }) {
            return {
              setAuthenticated() {},
              queueBoundary() { return Promise.resolve(false); },
              retry() {
                onProgress(${JSON.stringify(cloudProgress)}, "cloud");
                onConflict({
                  local: {
                    ...${JSON.stringify(cloudProgress)},
                    questId: "quest_local_first_light_456"
                  },
                  cloud: {
                    progress: ${JSON.stringify(cloudProgress)},
                    revision: 2
                  }
                });
                return Promise.resolve(true);
              },
              resolveConflict() { return Promise.resolve(true); }
            };
          }
        `
      });
    }
  );

  await page.goto("/play");
  await expectGameReady(page);
  await page.getByRole("button", { name: "Start First Light" }).click();
  await page.keyboard.press("ArrowDown");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));

  await expect(page.locator("body")).toHaveAttribute(
    "data-run-mode",
    "first-light"
  );
  await expect(page.locator("#seed-value")).toHaveText("FIRST-LIGHT-56");
  await expect(page.locator("#moves-value")).toHaveText("001");
  await expect(
    page.getByRole("dialog", { name: "Choose which Quest to keep" })
  ).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate(() =>
        localStorage.getItem("echo-maze:quest-progress:v1")
      )
    )
    .toBeNull();

  await page.getByRole("button", { name: "Choose Quest" }).click();
  await expect(
    page.getByRole("dialog", { name: "Choose your Intention" })
  ).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(
    page.getByRole("dialog", { name: "Choose which Quest to keep" })
  ).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate(() =>
        localStorage.getItem("echo-maze:quest-progress:v1")
      )
    )
    .toBeNull();

  await goToLevelStep(page, 3);
  await page.getByRole("button", { name: /Trail Scout/ }).click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-run-mode",
    "quest"
  );
  await expect
    .poll(() =>
      page.evaluate(() => {
        const progress = localStorage.getItem(
          "echo-maze:quest-progress:v1"
        );
        const locator = localStorage.getItem("echo-maze:active-run:v1");
        return {
          progress: progress ? JSON.parse(progress) : null,
          locator: locator ? JSON.parse(locator) : null
        };
      })
    )
    .toMatchObject({
      progress: {
        levelId: "trail-scout",
        labyrinthNumber: 1
      },
      locator: {
        levelId: "trail-scout",
        labyrinthNumber: 1,
        pending: false
      }
    });
  expect(
    await page.evaluate(() => {
      const locator = localStorage.getItem("echo-maze:active-run:v1");
      return locator ? JSON.parse(locator).seed : null;
    })
  ).not.toBe("FIRST-LIGHT-56");
});

test("lets a new Explorer skip First Light without starting a Quest", async ({
  page
}) => {
  await page.goto("/play");
  await expectGameReady(page);

  await page.getByRole("button", { name: "Skip to Quest" }).click();

  await expect(
    page.getByRole("dialog", { name: "Choose your Intention" })
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(localStorage)
          .filter((key) => key.startsWith("echo-maze:"))
          .sort()
      )
    )
    .toEqual(["echo-maze:first-light:v1"]);
});

test("keeps the First Light offer operable with reduced motion and 200 percent text", async ({
  page
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/play");
  await expectGameReady(page);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "32px";
  });

  const dialog = page.getByRole("dialog", { name: "Your First Light" });
  await expect(dialog).toBeVisible();
  await page.getByRole("button", { name: "Start First Light" }).focus();
  await expect(
    page.getByRole("button", { name: "Start First Light" })
  ).toBeFocused();

  const measurements = await dialog.evaluate((element) => {
    const buttons = [...element.querySelectorAll("button")];
    return {
      horizontalOverflow: element.scrollWidth - element.clientWidth,
      buttons: buttons.map((button) => {
        const bounds = button.getBoundingClientRect();
        return { width: bounds.width, height: bounds.height };
      }),
      animationDuration: getComputedStyle(element).animationDuration,
      transitionDuration: getComputedStyle(element).transitionDuration
    };
  });
  expect(measurements.horizontalOverflow).toBeLessThanOrEqual(1);
  for (const bounds of measurements.buttons) {
    expect(bounds.width).toBeGreaterThanOrEqual(44);
    expect(bounds.height).toBeGreaterThanOrEqual(44);
  }
  expect(Number.parseFloat(measurements.animationDuration) || 0)
    .toBeLessThanOrEqual(0.001);
  expect(Number.parseFloat(measurements.transitionDuration) || 0)
    .toBeLessThanOrEqual(0.001);
});

test("blocks a completed guest demo on return, reload, and direct links", async ({
  page
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "echo-maze:demo-access:v1",
      JSON.stringify({ version: 1, completed: true })
    );
  });

  await page.goto("/play");
  await expectGameReady(page);

  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem("echo-maze:demo-access:v1"))
    )
    .toBe(JSON.stringify({ version: 1, completed: true }));
  await expect(
    page.getByRole("dialog", { name: "Create an account for three free Runs." })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create account for three Runs" })
  ).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Choose your Intention" })
  ).not.toBeVisible();

  await page.reload();
  await expectGameReady(page);
  await expect(
    page.getByRole("dialog", { name: "Create an account for three free Runs." })
  ).toBeVisible();

  await page.goto("/play?seed=DEMO-GATE&level=trail-scout&labyrinth=2");
  await expectGameReady(page);
  await expect(
    page.getByRole("dialog", { name: "Create an account for three free Runs." })
  ).toBeVisible();
});

test("server guest admission survives local storage clearing", async ({
  page
}) => {
  const decisions = new Map();
  let admittedRunId = "";
  await page.route("**/api/access/config", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        enforcementEnabled: false,
        guestDemoEnforcementEnabled: true
      })
    })
  );
  await page.route("**/api/access/guest-runs", async (route) => {
    const request = route.request().postDataJSON();
    const runId = String(request.runId);
    if (!admittedRunId) {
      admittedRunId = runId;
    }
    const allowed = runId === admittedRunId;
    const duplicate = decisions.has(runId);
    decisions.set(runId, allowed);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        allowed,
        duplicate,
        freeRunsRemaining: 0,
        state: "guest-demo",
        guestDemoEnforcementEnabled: true,
        metered: true
      })
    });
  });

  await page.goto(
    "/play?seed=SERVER-FIRST&level=bright-start&labyrinth=1"
  );
  await expectGameReady(page);
  await expect(page.locator("#seed-value")).toHaveText("SERVER-FIRST");
  expect(admittedRunId).toMatch(/^access_[A-Za-z0-9_-]+$/);

  await page.evaluate(() => {
    localStorage.removeItem("echo-maze:demo-access:v1");
    localStorage.removeItem("echo-maze:active-run:v1");
  });
  await page.goto(
    "/play?seed=SERVER-SECOND&level=bright-start&labyrinth=1"
  );
  await expectGameReady(page);

  await expect(
    page.getByRole("dialog", { name: "Create an account for three free Runs." })
  ).toBeVisible();
  expect(new Set(decisions.keys()).size).toBe(2);
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem("echo-maze:demo-access:v1"))
    )
    .toContain('"completed":true');
});

test("hands the top layer from the demo gate to Clerk account creation", async ({
  page
}, testInfo) => {
  test.skip(Boolean(testInfo.project.use.isMobile), "One configured browser check per desktop engine is sufficient.");
  test.skip(!hasClerkPublishableKey, "Clerk is not configured for this browser run.");
  await page.addInitScript(() => {
    localStorage.setItem(
      "echo-maze:demo-access:v1",
      JSON.stringify({ version: 1, completed: true })
    );
  });

  await page.goto("/play");
  await expectGameReady(page);

  const demoGate = page.getByRole("dialog", {
    name: "Create an account for three free Runs."
  });
  await expect(demoGate).toBeVisible();
  await page
    .getByRole("button", { name: "Create account for three Runs" })
    .click();

  const createAccountHeading = page.getByRole("heading", {
    name: "Create your account"
  });
  // A non-throwing poll: a hanging Clerk development instance leaves this on
  // "loading" forever, and that external outage must reach the skip below, not
  // fail the gate.
  await expect
    .poll(
      async () =>
        (await createAccountHeading.isVisible()) ||
        (
          (await page.locator("#result-summary").textContent()) ?? ""
        ).includes("Account creation is unavailable"),
      { timeout: 15_000 }
    )
    .toBe(true)
    .catch(() => false);
  test.skip(
    !(await createAccountHeading.isVisible()),
    "Clerk could not initialize during this browser run."
  );
  await expect(demoGate).not.toBeVisible();
  await expect(createAccountHeading).toBeVisible();
});

test("shows a recovery action when gameplay code cannot load", async ({ page }) => {
  /** @type {string[]} */
  const gameplayErrors = [];
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      message.text().startsWith("Echo Maze gameplay failed to load.")
    ) {
      gameplayErrors.push(message.text());
    }
  });
  await page.route(
    /\/(?:src\/main\.js|assets\/main-[^/]+\.js)(?:\?.*)?$/,
    (route) => route.abort()
  );

  await page.goto("/play?seed=RETRY-KEEP&level=trail-scout&labyrinth=3");

  await expect(
    page.getByRole("heading", { name: "Echo Maze could not load." })
  ).toBeVisible();
  expect(gameplayErrors).toEqual(["Echo Maze gameplay failed to load."]);
  const retryLink = page.getByRole("link", { name: "Try again" });
  await expect(retryLink).toBeVisible();
  const retryUrl = new URL(
    (await retryLink.getAttribute("href")) ?? "",
    page.url()
  );
  expect(retryUrl.pathname).toBe("/play");
  expect(retryUrl.searchParams.get("seed")).toBe("RETRY-KEEP");
  expect(retryUrl.searchParams.get("level")).toBe("trail-scout");
  expect(retryUrl.searchParams.get("labyrinth")).toBe("3");
});

test("copies an Echo Postcard without changing normal gameplay URL", async ({
  page
}) => {
  await page.goto("/play");
  await page.getByRole("button", { name: "Skip to Quest" }).click();
  await goToLevelStep(page, 3);
  await page.getByRole("button", { name: /Trail Scout/ }).click();
  await expect(page.locator("#seed-value")).not.toHaveText("");
  const seed = await page.locator("#seed-value").textContent();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (/** @type {string} */ value) => {
          Reflect.set(window, "__copiedShareLink", value);
        }
      }
    });
  });

  await page.getByRole("button", { name: /Copy Echo Postcard/i }).click();
  await expect(page.locator("#event-ribbon")).toContainText(
    "Echo Postcard copied"
  );

  expect(new URL(page.url()).pathname).toBe("/play");
  expect(new URL(page.url()).search).toBe("");
  const shareLink = new URL(
    await page.evaluate(() => Reflect.get(window, "__copiedShareLink"))
  );
  expect(shareLink.pathname).toBe("/play");
  expect(shareLink.searchParams.get("postcard")).toBe("1");
  expect(shareLink.searchParams.get("seed")).toBe(seed);
  expect(shareLink.searchParams.get("level")).toBe("trail-scout");
  expect(shareLink.searchParams.get("labyrinth")).toBe("1");
  expect([...shareLink.searchParams.keys()]).toEqual([
    "postcard",
    "seed",
    "level",
    "labyrinth",
    "region",
    "rules"
  ]);
  expect(shareLink.search).not.toMatch(
    /identity|profile|score|route|action|answer|prompt|timestamp|runId|replay|token|user/i
  );

  await page.goto(`${shareLink.pathname}${shareLink.search}`);
  await expect(page.locator("#seed-value")).toHaveText(seed ?? "");
  await expect(page.locator("#event-ribbon")).toContainText(
    "Echo Postcard opened"
  );
  const firstAccessRunId = await page.evaluate(() => {
    const locator = JSON.parse(
      localStorage.getItem("echo-maze:active-run:v1") ?? "null"
    );
    return locator?.runId;
  });
  expect(firstAccessRunId).toMatch(/^access_[A-Za-z0-9_-]+$/);
  await page.reload();
  const reloadedAccessRunId = await page.evaluate(() => {
    const locator = JSON.parse(
      localStorage.getItem("echo-maze:active-run:v1") ?? "null"
    );
    return locator?.runId;
  });
  expect(reloadedAccessRunId).toBe(firstAccessRunId);
  await expect(page.locator("#quest-stage")).toHaveText(
    /Labyrinth 1 of 20.*Foundation/
  );
});

test("restarts the same active Labyrinth after a clean play-route refresh", async ({
  page
}) => {
  await page.goto("/play");
  await page.getByRole("button", { name: "Skip to Quest" }).click();
  await goToLevelStep(page, 3);
  await page.getByRole("button", { name: /Trail Scout/ }).click();
  await expect(page.locator("#seed-value")).not.toHaveText("");
  const seed = await page.locator("#seed-value").textContent();

  await page.reload();

  expect(new URL(page.url()).pathname).toBe("/play");
  expect(new URL(page.url()).search).toBe("");
  await expect(page.locator("#seed-value")).toHaveText(seed ?? "");
  await expect(page.locator("#quest-stage")).toHaveText(
    /Labyrinth 1 of 20.*Foundation/
  );
});

test("uses newer Quest Progress instead of a stale active Run locator", async ({
  page
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "echo-maze:quest-progress:v1",
      JSON.stringify({
        version: 1,
        levelId: "trail-scout",
        labyrinthNumber: 2,
        completedLabyrinths: 1,
        usedMapFingerprints: [],
        usedQuestionIds: [],
        nextQuestionOrdinal: 0,
        complete: false
      })
    );
    localStorage.setItem(
      "echo-maze:active-run:v1",
      JSON.stringify({
        version: 1,
        seed: "STALE-LOCATOR",
        levelId: "bright-start",
        labyrinthNumber: 1
      })
    );
  });

  await page.goto("/play");

  await expect(page.locator("#quest-stage")).toContainText("Labyrinth 2 of 20");
  await expect(page.locator("#seed-value")).not.toHaveText("STALE-LOCATOR");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const locator = JSON.parse(
          localStorage.getItem("echo-maze:active-run:v1") ?? "null"
        );
        return `${locator?.levelId}:${locator?.labyrinthNumber}`;
      })
    )
    .toBe("trail-scout:2");
});

test("normalizes legacy root shared links to play without changing Labyrinth metadata", async ({ page }) => {
  await page.goto(
    "/?seed=LEGACY-THRESHOLD&level=trail-scout&labyrinth=13"
  );

  await expect(page.getByLabel(/Interactive maze/)).toBeVisible();
  const currentUrl = new URL(page.url());
  expect(currentUrl.pathname).toBe("/play");
  expect(currentUrl.searchParams.get("seed")).toBe("LEGACY-THRESHOLD");
  expect(currentUrl.searchParams.get("level")).toBe("trail-scout");
  expect(currentUrl.searchParams.get("labyrinth")).toBe("13");
  await expect(page.locator("#quest-stage")).toHaveText(
    /Labyrinth 13 of 20.*Advanced/
  );
});

test("normalizes invalid shared parameters with a readable notice", async ({ page }) => {
  await page.goto("/play?seed=bad%20seed!!&level=unknown&labyrinth=99");

  await expect(page.locator("#seed-value")).toHaveText("BAD-SEED");
  await expect(page.locator("#quest-stage")).toHaveText(
    /Labyrinth 1 of 20.*Foundation/
  );
  await expect(page.locator("#event-ribbon")).toHaveText(
    "This share link was adjusted to a safe Labyrinth."
  );
});

test("keeps the landing page operable at mobile width, reduced motion, and 200 percent text", async ({
  page
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  await page.getByRole("link", { name: "Enter the Maze" }).focus();
  await expect(page.getByRole("link", { name: "Enter the Maze" })).toBeFocused();
  const landingActions = page.locator(".landing-page a:visible, .landing-page button:visible");
  for (let index = 0; index < (await landingActions.count()); index += 1) {
    const action = landingActions.nth(index);
    const bounds = await action.boundingBox();
    expect(bounds?.width, `landing action ${index} width`).toBeGreaterThanOrEqual(44);
    expect(bounds?.height, `landing action ${index} height`).toBeGreaterThanOrEqual(44);
  }

  await page.evaluate(() => {
    document.documentElement.style.fontSize = "32px";
  });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(1);
});
