import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { expectGameReady } from "./game-ready.js";
import { buildOfflineAssetPackage } from "../../scripts/sync-offline-assets.mjs";
import { RUN_START_ROWS, isChunkHeldByRow } from "../../scripts/check-bundle-budget.mjs";
const ENGINE_PATTERN = "**/assets/game-session-*.js";
const PLAY_URL = "/play?seed=ENGINE-LAZY-1&level=trail-scout";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("echo-maze:first-light:v1", "seen");
  });
});

test("US-01.5 a failed engine import shows the retry notice, starts no Run, and Retry recovers", async ({
  page,
}) => {
  let attempts = 0;
  await page.route(ENGINE_PATTERN, (route) => {
    attempts += 1;
    return attempts === 1 ? route.abort("failed") : route.continue();
  });

  await page.goto(PLAY_URL);
  await expectGameReady(page);

  const notice = page.locator("#engine-notice");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("No Run started");
  await expect(page.locator("#engine-retry")).toBeFocused();
  await expect(page.locator("#seed-value")).toHaveText("");
  expect(
    await page.evaluate(() => localStorage.getItem("echo-maze:active-run:v1")),
  ).toBeNull();

  await page.locator("#engine-retry").click();

  await expect(notice).toBeHidden();
  await expect(page.locator("#seed-value")).toHaveText("ENGINE-LAZY-1");
  await expect(page.getByLabel(/Interactive maze/)).toBeVisible();
});

test("US-01.6 Continue Offline loads the lazy engine chunk from the pinned package with no network", async ({
  context,
  page,
}) => {
  const manifest = JSON.parse(
    readFileSync("dist-e2e/.vite/manifest.json", "utf8"),
  );
  const assetPackage = buildOfflineAssetPackage(
    manifest,
    readdirSync("dist-e2e/assets"),
  );

  await page.goto(PLAY_URL);
  await expectGameReady(page);

  const pinResult = await page.evaluate(
    async ({ version, assets }) => {
      const registration = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise((resolve) => {
          navigator.serviceWorker.addEventListener(
            "controllerchange",
            resolve,
            { once: true },
          );
        });
      }
      const worker =
        navigator.serviceWorker.controller ??
        registration.active ??
        registration.waiting;
      if (!worker) {
        return { ok: false };
      }
      const shell = [location.pathname + location.search, "/play", "/"].map(
        (url) => ({ url, scope: "public" }),
      );
      return new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = (event) => resolve(event.data);
        worker.postMessage(
          { type: "pin", version, assets: [...shell, ...assets] },
          [channel.port2],
        );
      });
    },
    { version: assetPackage.version, assets: assetPackage.assets },
  );
  expect(pinResult).toMatchObject({ ok: true });

  await context.setOffline(true);
  /** @type {import("@playwright/test").Response[]} */
  const engineResponses = [];
  /** @type {string[]} */
  const failed = [];
  page.on("response", (response) => {
    if (/game-session-.*[.]js$/.test(response.url())) {
      engineResponses.push(response);
    }
  });
  page.on("requestfailed", (request) => failed.push(request.url()));
  await page.reload();
  await expectGameReady(page);

  await expect(page.locator("#seed-value")).toHaveText("ENGINE-LAZY-1");
  await expect(page.locator("#engine-notice")).toBeHidden();
  // Every packaged asset and every Run start chunk loads offline. Other lazy chunks (Clerk, Run recovery) may fail.
  const packaged = new Set(assetPackage.assets.map((asset) => asset.url));
  const failedAssets = failed
    .map((url) => new URL(url).pathname)
    .filter(
      (pathname) =>
        packaged.has(pathname) ||
        (pathname.startsWith("/assets/") &&
          isChunkHeldByRow(pathname.slice("/assets/".length), RUN_START_ROWS)),
    );
  expect(failedAssets).toEqual([]);
  expect(engineResponses.length).toBeGreaterThan(0);
  expect(
    engineResponses.every((response) => response.fromServiceWorker()),
  ).toBe(true);
});
