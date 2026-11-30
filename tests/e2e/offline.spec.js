import { expect, test } from "@playwright/test";
import { expectGameReady } from "./game-ready.js";
import { createRun } from "../../src/game/engine-gen1/game-session.js";
import { getQuestRunRuleset } from "../../src/game/run-ruleset.js";
import { getLabyrinthConfig } from "../../src/questions/quest-levels.js";

const KEY_BY_DIRECTION = /** @type {Record<string, string>} */ ({
  up: "ArrowUp",
  right: "ArrowRight",
  down: "ArrowDown",
  left: "ArrowLeft"
});

test("B-45: serves shell and starts a Run offline after service worker pin", async ({
  context,
  page
}) => {
  const seed = "OFFLINE-SW-1";
  const run = createRun(seed, {
    ...getLabyrinthConfig("trail-scout", 1),
    ruleset: getQuestRunRuleset(1)
  });
  const firstOpenMove = (
    /** @type {const} */ ([
      ["up", -1, 0],
      ["right", 0, 1],
      ["down", 1, 0],
      ["left", 0, -1]
    ])
  ).find(
    ([, dr, dc]) =>
      run.labyrinth[run.explorer.row + dr]?.[run.explorer.col + dc] === 1
  );
  if (!firstOpenMove) {
    throw new Error("Expected at least one open tile from start.");
  }

  await page.addInitScript(() => {
    localStorage.setItem("echo-maze:first-light:v1", "seen");
  });

  await page.goto(`/play?seed=${seed}&level=trail-scout`);
  await expectGameReady(page);

  const pinResult = await page.evaluate(async () => {
    if (!("serviceWorker" in navigator)) {
      return { ok: false, reason: "unsupported" };
    }
    const registration = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => {
        navigator.serviceWorker.addEventListener("controllerchange", resolve, {
          once: true
        });
      });
    }
    const worker =
      navigator.serviceWorker.controller ??
      registration.active ??
      registration.waiting ??
      registration.installing;
    if (!worker) {
      return { ok: false, reason: "no-worker" };
    }
    const urls = new Set([
      location.href,
      `${location.origin}/play`,
      `${location.origin}/`,
      ...performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .filter((url) => {
          if (!url.startsWith(location.origin)) return false;
          const pathname = new URL(url).pathname;
          return !pathname.startsWith("/api/") && pathname !== "/sw.js";
        })
    ]);
    const assets = [...urls].map((url) => ({ url, scope: "public" }));
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = (event) => resolve(event.data);
      worker.postMessage(
        { type: "pin", version: "e2e-offline-v1", assets },
        [channel.port2]
      );
    });
  });
  expect(pinResult).toMatchObject({ ok: true, version: "e2e-offline-v1" });

  await context.setOffline(true);
  await page.reload();
  await expectGameReady(page);
  await expect(page.getByLabel(/Interactive maze/)).toBeVisible();
  await expect(page.locator("#seed-value")).toHaveText(seed);

  await page.getByLabel(/Interactive maze/).focus();
  await page.keyboard.press(KEY_BY_DIRECTION[firstOpenMove[0]]);
  await expect(page.locator("#moves-value")).toHaveText("001");
});
