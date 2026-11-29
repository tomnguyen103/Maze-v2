import { expect, test } from "@playwright/test";
import { expectGameReady } from "./game-ready.js";

test("B-44: landing enters a production Run without the e2e test player seam", async ({
  page
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, "__echoMazePlayerDependencies", {
      configurable: true,
      get() {
        Reflect.set(globalThis, "__echoMazePlayerDependenciesRead", true);
        return undefined;
      }
    });
  });

  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Echo Maze" })).toBeVisible();
  await page.getByRole("link", { name: "Enter the Maze" }).click();

  await expect(page).toHaveURL(/\/play$/);
  await expectGameReady(page);
  await expect(page.getByLabel(/Interactive maze/)).toBeVisible();

  const seamRead = await page.evaluate(() =>
    Boolean(Reflect.get(globalThis, "__echoMazePlayerDependenciesRead"))
  );
  expect(seamRead).toBe(false);
});
