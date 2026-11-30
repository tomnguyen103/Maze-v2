import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { expectGameReady } from "./game-ready.js";
import { buildOfflineAssetPackage } from "../../scripts/sync-offline-assets.mjs";

/**
 * The offline package of the build that the current project serves.
 *
 * @param {import("@playwright/test").TestInfo} testInfo
 */
function offlinePackageUrls(testInfo) {
  const dist = String(testInfo.project.use.baseURL).endsWith(":4174") ? "dist" : "dist-e2e";
  const manifest = JSON.parse(readFileSync(`${dist}/.vite/manifest.json`, "utf8"));
  const assetPackage = buildOfflineAssetPackage(manifest, readdirSync(`${dist}/assets`));
  return new Set(assetPackage.assets.map((asset) => asset.url));
}

test("B-44: landing enters a production Run without the e2e test player seam", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, "__echoMazePlayerDependencies", {
      configurable: true,
      get() {
        Reflect.set(globalThis, "__echoMazePlayerDependenciesRead", true);
        return undefined;
      },
    });
  });

  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Echo Maze" })).toBeVisible();
  await page.getByRole("link", { name: "Enter the Maze" }).click();

  await expect(page).toHaveURL(/\/play$/);
  await expectGameReady(page);
  await expect(page.getByLabel(/Interactive maze/)).toBeVisible();

  const seamRead = await page.evaluate(() =>
    Boolean(Reflect.get(globalThis, "__echoMazePlayerDependenciesRead")),
  );
  expect(seamRead).toBe(false);
});

/**
 * Records every build JavaScript request until `data-game-ready`, so a chunk that
 * lands on the critical path of a Run shows up here.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} url
 */
async function recordRunStartScripts(page, url) {
  /** @type {string[]} */
  const scripts = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/assets/") && pathname.endsWith(".js")) {
      scripts.push(pathname.split("/").pop() ?? pathname);
    }
  });
  await page.goto(url);
  await expectGameReady(page);
  return scripts;
}

const engineChunk = (/** @type {string[]} */ scripts) =>
  scripts.filter((name) => name.startsWith("game-session-"));

test("US-01.3 landing requests no engine chunk", async ({ page }) => {
  const scripts = await (async () => {
    /** @type {string[]} */
    const seen = [];
    page.on("request", (request) => {
      seen.push(new URL(request.url()).pathname);
    });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Echo Maze" }),
    ).toBeVisible();
    await page.waitForLoadState("networkidle");
    return seen;
  })();
  expect(
    scripts.filter((path) => /engine-handle-|game-session-/.test(path)),
  ).toEqual([]);
});

for (const [kind, url] of /** @type {const} */ ([
  ["Quest", "/play?seed=RUN-START-1&level=trail-scout"],
  ["Daily", `/play?daily=${new Date().toISOString().slice(0, 10)}`],
  ["demo", "/play"],
])) {
  test(`US-01.3 a ${kind} Run loads the engine once, after the handle, before ready`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      localStorage.setItem("echo-maze:first-light:v1", "seen");
    });
    const scripts = await recordRunStartScripts(page, url);
    expect(engineChunk(scripts)).toHaveLength(1);
    expect(scripts.filter((name) => name.startsWith("engine-gen2-"))).toEqual([]);
    const handleAt = scripts.findIndex((name) =>
      name.startsWith("engine-handle-"),
    );
    expect(handleAt).toBeGreaterThanOrEqual(0);
    expect(
      scripts.findIndex((name) => name.startsWith("game-session-")),
    ).toBeGreaterThan(handleAt);
    // Continue Offline replays this load with no network, so the package must hold every
    // chunk. Clerk is the one exception: sign-in needs the network.
    const packaged = offlinePackageUrls(testInfo);
    expect(
      scripts.filter(
        (name) => !name.startsWith("clerk-") && !packaged.has(`/assets/${name}`),
      ),
    ).toEqual([]);
  });
}
