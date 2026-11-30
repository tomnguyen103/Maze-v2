// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import { createDailyShell } from "../src/game/shell/daily-shell.js";

afterEach(() => {
  window.history.replaceState({}, "", "/play");
  vi.restoreAllMocks();
});

/** @param {Promise<boolean>} result the result of the Run start */
function dailyShellWith(result) {
  const startRun = vi.fn(() => result);
  const elements = new Proxy(
    {},
    { get: () => Object.assign(document.createElement("div"), { open: false }) }
  );
  const shell = createDailyShell(
    /** @type {any} */ ({
      elements,
      playerController: { getRunAccessConfig: async () => {} },
      lazyShellView: () => async () => null,
      startRun,
      updateInterface: vi.fn(),
      announce: vi.fn()
    })
  );
  return { shell, startRun };
}

describe("startDailyRun", () => {
  it("keeps the URL and returns false when the Run does not start", async () => {
    const { shell, startRun } = dailyShellWith(Promise.resolve(false));
    expect(await shell.startDailyRun()).toBe(false);
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe("");
  });

  it("sets the Daily URL and returns true after the Run starts", async () => {
    const { shell } = dailyShellWith(Promise.resolve(true));
    expect(await shell.startDailyRun()).toBe(true);
    expect(window.location.search).toMatch(/^\?daily=\d{4}-\d{2}-\d{2}$/);
  });
});
