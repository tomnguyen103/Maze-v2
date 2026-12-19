// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { createPlayerController } from "../../src/player/player-controller.js";
import { mountPlayer } from "../helpers/player-dom.js";
import { barrier, memoryStorage } from "./path-helpers.js";
import { saveRunRecord, loadRunRecords, scrubRunReplays } from "../../src/game/storage.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  document.body.replaceChildren();
  localStorage.clear();
});

/** @param {Record<string, unknown>} overrides */
function start(overrides = {}) {
  mountPlayer();
  const clerkBrowser = {
    initialize: async () => true,
    user: /** @type {{ id: string } | null} */ ({ id: "user_first" })
  };
  const client = {
    getLeaderboard: async () => ({ entries: [], globalMaxScore: 0 }),
    getProfile: async () => ({ profile: { username: clerkBrowser.user?.id, explorerPalette: "teal", playgroundPalette: "daylight" } }),
    getLearningJournal: async () => ({ journal: { version: 1, events: [] } }),
    ...overrides
  };
  vi.stubEnv("VITE_ENABLE_E2E_PLAYER_DEPENDENCIES", "true");
  vi.stubGlobal("__echoMazePlayerDependencies", { clerkBrowser, client });
  const controller = createPlayerController({
    getScorePartition: () => ({
      atlasRegionId: "advanced", rulesetRevision: "tide-doors-v1",
      regionLabel: "Advanced", rulesetLabel: "Tide Doors"
    })
  });
  return { controller, clerkBrowser };
}

it.each(["same", "switch", "logout", "return"])("binds pending Daily success and failure to the session after %s", async change => {
  for (const fails of [true, false]) {
    const gate = barrier();
    const submitVerifiedDaily = vi.fn(async () => {
      await gate.pending;
      if (fails) throw new Error("offline");
      return { improved: true };
    });
    const { controller, clerkBrowser } = start({ submitVerifiedDaily });
    await controller.isAuthenticated();
    const request = controller.submitVerifiedDaily({ idempotencyKey: "daily_state_path" });
    await vi.waitFor(() => expect(submitVerifiedDaily).toHaveBeenCalledOnce());
    if (change !== "same") {
      clerkBrowser.user = change === "logout" ? null : { id: "user_next" };
      await controller.isAuthenticated();
      if (change === "return") {
        clerkBrowser.user = { id: "user_first" };
        await controller.isAuthenticated();
      }
    }
    gate.release();
    const response = await request;
    expect(response.state).toBe(change !== "same" ? "signed-out" : fails ? "network-failure" : "verified");
    expect(document.getElementById("player-name")?.textContent).toBe(clerkBrowser.user?.id ?? "Guest");
  }
});

it.each([0, 1, 2, 3])("keeps the Global Scoreboard partition under response failure mask %i", async mask => {
  for (const order of [[0, 1], [1, 0]]) {
    const gates = [barrier(), barrier()];
    let index = 0;
    const { controller } = start({
      async getLeaderboard() {
        const i = index++;
        await gates[i].pending;
        if (mask & (1 << i)) throw new Error("unavailable-" + i);
        return { globalMaxScore: 100 + i, entries: [{ username: "Explorer-" + i, score: 100 + i }] };
      }
    });
    await controller.isAuthenticated();
    const select = document.querySelector("#scoreboard-partition");
    if (!(select instanceof HTMLSelectElement)) throw new Error("Missing scoreboard");
    select.value = "classic-v1";
    select.dispatchEvent(new Event("change"));
    expect(index).toBe(2);
    for (const i of order) {
      gates[i].release();
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    expect(document.getElementById("scoreboard-partition-label")?.textContent).toContain("Classic Rules");
    expect(document.getElementById("global-max-score")?.textContent).toBe(mask & 2 ? "—" : "101");
    expect(document.getElementById("scoreboard-list")?.textContent).not.toContain("Explorer-0");
    if (!(mask & 2)) expect(document.getElementById("scoreboard-list")?.textContent).toContain("Explorer-1");
  }
});

it("projects replay ownership across reload and removal without losing the Run Record", () => {
  const owners = ["user_first", "user_second", null];
  for (const owner of owners) for (const viewer of owners) {
    const storage = memoryStorage();
    const result = saveRunRecord({
      elapsedMs: 300, moves: 2, seed: "WITH-TRAIL", outcome: "escaped", echoesCollected: 3,
      replay: {
        version: 1,
        actions: [{ type: "move", direction: "right", elapsedMs: 120 },
          { type: "challenge-outcome", outcome: "correct", elapsedMs: 300 }],
        terminal: { outcome: "escaped", moves: 2, elapsedMs: 300, echoesCollected: 3,
          echoTotal: 3, wardensDefeated: 1, score: 750, vitality: 3 }
      }
    }, storage, owner);
    expect(result.saved).toBe(true);
    expect(Boolean(loadRunRecords(storage, viewer)[0].replay), JSON.stringify({ owner, viewer })).toBe(owner === viewer);
    scrubRunReplays(storage);
    scrubRunReplays(storage);
    const records = loadRunRecords(storage, owner);
    expect(records).toHaveLength(1);
    expect(records[0]).not.toHaveProperty("replay");
  }
});
