import { expect, it, vi } from "vitest";
import { lazyShellView } from "../../src/game/shell/hud.js";

vi.mock("../../src/game/shell/elements.js", () => ({}));
vi.mock("../../src/game/shell/audio.js", () => ({}));
vi.mock("../../src/game/shell/player.js", () => ({}));

it.each([0, 1, 2, 3])("shares a shell import across callers after %i failures", async (failures) => {
  const view = {};
  const notify = vi.fn();
  const load = vi.fn(async () => {
    if (load.mock.calls.length <= failures) throw new Error("offline");
    return view;
  });
  const first = vi.fn(() => load());
  const request = lazyShellView(first, load, "Records", notify);
  for (let attempt = 0; attempt < failures + 2; attempt++) {
    const results = await Promise.all([request(), request(), request()]);
    for (const result of results) expect(result).toBe(attempt < failures ? null : view);
    expect(notify).toHaveBeenCalledTimes(Math.min(attempt + 1, failures));
    if (attempt < failures) expect(notify).toHaveBeenLastCalledWith(attempt > 0);
  }
  expect(first).toHaveBeenCalledOnce();
  expect(load).toHaveBeenCalledTimes(failures + 1);
});
