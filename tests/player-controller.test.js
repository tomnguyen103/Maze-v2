// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from "vitest";

const profile = {
  username: "Moss Runner",
  explorerPalette: "teal",
  playgroundPalette: "daylight"
};
const clerkBrowser = {
  /** @type {{ id: string } | null} */
  user: { id: "user_123" },
  getToken: vi.fn(async () => "token"),
  initialize: vi.fn(async () => true),
  openSignIn: vi.fn(async () => true),
  openSignUp: vi.fn(async () => true),
  openUserProfile: vi.fn(async () => true),
  signOut: vi.fn(async () => {})
};
const client = {
  getLeaderboard: vi.fn(async () => ({ entries: [], globalMaxScore: 0 })),
  getVerifiedDailyLeaderboard: vi.fn(async () => ({
    date: "2026-07-26",
    entries: []
  })),
  getProfile: vi.fn(
    /** @returns {Promise<{ profile: typeof profile | null }>} */
    async () => ({ profile: null })
  ),
  getQuestProgress: vi.fn(async () => ({ record: null })),
  saveProfile: vi.fn(async () => ({ profile })),
  saveQuestProgress: vi.fn(async () => ({
    record: { progress: { questId: "quest_cloud_123" }, revision: 1 }
  })),
  submitScore: vi.fn(async () => ({})),
  submitOfflineRun: vi.fn(async () => ({
    status: "accepted",
    duplicate: false
  })),
  submitVerifiedDaily: vi.fn(async () => ({
    verification: "verified-replay-v1",
    bestResult: "created",
    improved: true
  })),
  authorizeRun: vi.fn(async () => ({
    allowed: true,
    duplicate: false,
    freeRunsRemaining: 2,
    state: "free"
  })),
  issueOfflineReceipt: vi.fn(async () => ({
    receipt: { binding: { runId: "access_01J1MOSSWATCH" } },
    assetPackage: { version: "build_01MOSS", assets: [] }
  })),
  getRunAccessConfig: vi.fn(async () => ({ enforcementEnabled: false })),
  getRunAccess: vi.fn(async () => ({
    freeRunsRemaining: 3,
    state: "free"
  })),
  createLifetimeCheckout: vi.fn(async () => ({
    checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_echo",
    state: "checkout_open"
  })),
  confirmLifetimeCheckout: vi.fn(async () => ({
    lifetime: true,
    state: "lifetime_active"
  })),
  getLearningJournal: vi.fn(async () => ({
    journal: { version: 1, events: [] }
  })),
  saveLearningJournal: vi.fn(async (journal) => ({ journal })),
  clearLearningJournal: vi.fn(async () => {})
};

/** @type {() => void} */
let clerkOnChange = () => {};
vi.mock("../src/player/clerk-browser.js", () => ({
  createClerkBrowser: (
    /** @type {{ onChange: () => void }} */ options
  ) => {
    clerkOnChange = options.onChange;
    return clerkBrowser;
  }
}));
const createPlayerApiClient = vi.fn(
  /** @param {{ getClassroomId?: () => string | null }} [_options] */
  (_options) => {
    void _options;
    return client;
  }
);

vi.mock("../src/player/player-client.js", () => ({
  createPlayerApiClient,
  createRunIdempotencyKey: vi.fn(() => "run-key")
}));
vi.mock("../src/player/palettes.js", () => ({
  applyPlayerPalettes: vi.fn(),
  DEFAULT_PLAYER_PROFILE: {
    username: "",
    explorerPalette: "teal",
    playgroundPalette: "daylight"
  }
}));

const { createPlayerController } = await import(
  "../src/player/player-controller.js"
);

describe("Player Profile dialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // A controller's boot chain can outlive the test that created it, so a
    // one-shot Profile response is not safe here: a leaked call from the
    // previous test would consume it. Each test restores the signed-out
    // default and overrides it with a persistent value instead.
    client.getProfile.mockResolvedValue({ profile: null });
    clerkBrowser.user = { id: "user_123" };
    clerkOnChange = () => {};
    localStorage.clear();
    document.body.innerHTML = `
      <button id="player-auth-button"></button>
      <button id="player-close"></button>
      <dialog id="player-dialog">
        <p id="player-dialog-intro"></p>
        <form id="player-form">
          <input id="player-username" name="username" />
          <input type="radio" name="explorerPalette" value="teal" checked />
          <input type="radio" name="playgroundPalette" value="daylight" checked />
          <button id="player-save" type="submit">Save profile</button>
        </form>
        <p id="player-form-status"></p>
      </dialog>
      <span id="global-max-score"></span>
      <span id="player-name"></span>
      <button id="player-button"></button>
      <span id="player-score"></span>
      <button id="scoreboard-close"></button>
      <dialog id="scoreboard-dialog"></dialog>
      <label for="scoreboard-partition">Rules</label>
      <select id="scoreboard-partition"></select>
      <p id="scoreboard-partition-label"></p>
      <ol id="scoreboard-list"></ol>
      <button id="scoreboard-button"></button>
      <p id="scoreboard-status"></p>
      <button id="player-sign-out"></button>
      <a id="classroom-link" href="/class" hidden>Classroom</a>
    `;
  });

  it("defaults the board to the current Run partition and exposes Classic Rules", async () => {
    createPlayerController({
      getScorePartition: () => ({
        atlasRegionId: "advanced",
        rulesetRevision: "tide-doors-v1",
        regionLabel: "Advanced",
        rulesetLabel: "Tide Doors"
      })
    });

    await vi.waitFor(() =>
      expect(client.getLeaderboard).toHaveBeenCalledWith({
        atlasRegionId: "advanced",
        rulesetRevision: "tide-doors-v1"
      })
    );
    const select = /** @type {HTMLSelectElement} */ (
      document.getElementById("scoreboard-partition")
    );
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "Advanced · Tide Doors",
      "Advanced · Classic Rules"
    ]);
    expect(document.getElementById("scoreboard-partition-label")?.textContent)
      .toBe("Showing Advanced · Tide Doors.");

    select.value = "classic-v1";
    select.dispatchEvent(new Event("change"));
    await vi.waitFor(() =>
      expect(client.getLeaderboard).toHaveBeenLastCalledWith({
        atlasRegionId: "advanced",
        rulesetRevision: "classic-v1"
      })
    );
  });

  it.each([
    ["classic-v2", "Classic Rules", ["Foundation · Classic Rules"], ["classic-v2"]],
    [
      "echo-hush-v2",
      "Echo Hush",
      ["Foundation · Echo Hush", "Foundation · Classic Rules"],
      ["echo-hush-v2", "classic-v2"]
    ]
  ])("lists the Classic Rules of its own generation for the successor %s", async (revision, label, texts, values) => {
    createPlayerController({
      getScorePartition: () => ({
        atlasRegionId: "foundation",
        rulesetRevision: revision,
        regionLabel: "Foundation",
        rulesetLabel: label
      })
    });
    await vi.waitFor(() => expect(client.getLeaderboard).toHaveBeenCalled());
    const select = /** @type {HTMLSelectElement} */ (
      document.getElementById("scoreboard-partition")
    );
    expect([...select.options].map((option) => option.textContent)).toEqual(texts);
    expect([...select.options].map((option) => option.value)).toEqual(values);
  });

  it("submits an escaped Run with its runId, actionLog, and replayOwnerId (V1 PR 2)", async () => {
    client.getProfile.mockResolvedValue({ profile });
    const controller = createPlayerController();
    await vi.waitFor(() =>
      expect(document.getElementById("player-name")?.textContent).toBe(
        "Moss Runner"
      )
    );

    const actionLog = {
      version: /** @type {const} */ (2),
      actions: [{ type: /** @type {const} */ ("move"), direction: /** @type {const} */ ("right"), elapsedMs: 100 }]
    };
    await controller.submitEscapedRun(
      {
        runId: "access_01J1MOSSWATCH",
        seed: "MOSS-WATCH-11",
        moves: 81,
        elapsedMs: 92000,
        score: 850,
        wardensDefeated: 2,
        echoesCollected: 3,
        atlasRegionId: "foundation",
        rulesetRevision: "echo-hush-v1",
        replayOwnerId: "user_123",
        actionLog
      },
      "trail-scout",
      4
    );

    expect(client.submitScore).toHaveBeenCalledWith({
      idempotencyKey: "run-key",
      runId: "access_01J1MOSSWATCH",
      levelId: "trail-scout",
      labyrinthNumber: 4,
      seed: "MOSS-WATCH-11",
      atlasRegionId: "foundation",
      rulesetRevision: "echo-hush-v1",
      replayOwnerId: "user_123",
      actionLog
    });
  });

  it("suppresses /api/scores submission for guest-replay or missing actionLog/runId", async () => {
    client.getProfile.mockResolvedValue({ profile });
    const controller = createPlayerController();
    await vi.waitFor(() =>
      expect(document.getElementById("player-name")?.textContent).toBe("Moss Runner")
    );

    const base = {
      seed: "MOSS-WATCH-11",
      moves: 81,
      elapsedMs: 92000,
      score: 850,
      wardensDefeated: 2,
      echoesCollected: 3,
      atlasRegionId: "foundation",
      rulesetRevision: "echo-hush-v1"
    };
    await controller.submitEscapedRun({ ...base, runId: "access_01J1MOSSWATCH", actionLog: null }, "trail-scout", 4);
    await controller.submitEscapedRun(
      {
        ...base,
        runId: "access_01J1MOSSWATCH",
        replayOwnerId: "guest-replay",
        actionLog: { version: 2, actions: [{ type: "move", direction: "right", elapsedMs: 100 }] }
      },
      "trail-scout",
      4
    );
    await controller.submitEscapedRun(
      { ...base, actionLog: { version: 2, actions: [{ type: "move", direction: "right", elapsedMs: 100 }] } },
      "trail-scout",
      4
    );

    expect(client.submitScore).not.toHaveBeenCalled();
  });

  it("does not render a stale response under a newer partition label", async () => {
    /** @type {(value: { globalMaxScore: number, entries: Record<string, unknown>[] }) => void} */
    let resolveCurrent = () => {};
    const getLeaderboard = /** @type {any} */ (client.getLeaderboard);
    getLeaderboard
      .mockReset()
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveCurrent = resolve;
      }))
      .mockResolvedValueOnce({
        globalMaxScore: 700,
        entries: [{ username: "Classic Fox", score: 700 }]
      });
    createPlayerController({
      getScorePartition: () => ({
        atlasRegionId: "advanced",
        rulesetRevision: "tide-doors-v1",
        regionLabel: "Advanced",
        rulesetLabel: "Tide Doors"
      })
    });
    await vi.waitFor(() =>
      expect(client.getLeaderboard).toHaveBeenCalledTimes(1)
    );
    const select = /** @type {HTMLSelectElement} */ (
      document.getElementById("scoreboard-partition")
    );
    select.value = "classic-v1";
    select.dispatchEvent(new Event("change"));
    await vi.waitFor(() =>
      expect(document.getElementById("scoreboard-list")?.textContent)
        .toContain("Classic Fox")
    );
    expect(document.getElementById("scoreboard-partition-label")?.textContent)
      .toBe("Showing Advanced · Classic Rules.");

    resolveCurrent({
      globalMaxScore: 1200,
      entries: [{ username: "Tide Fox", score: 1200 }]
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(document.getElementById("scoreboard-partition-label")?.textContent)
      .toBe("Showing Advanced · Classic Rules.");
    expect(document.getElementById("scoreboard-list")?.textContent)
      .not.toContain("Tide Fox");
    expect(document.getElementById("global-max-score")?.textContent)
      .toBe("700");
  });

  it("binds Class Play storage to scoped calls and shows useful navigation", async () => {
    localStorage.setItem(
      "echo-maze:selected-classroom:v1:user_123",
      "org_class_1"
    );
    createPlayerController();

    const options = createPlayerApiClient.mock.calls.at(-1)?.[0];
    expect(options?.getClassroomId?.()).toBe("org_class_1");
    await vi.waitFor(() => {
      expect(
        /** @type {HTMLAnchorElement} */ (
          document.getElementById("classroom-link")
        ).hidden
      ).toBe(false);
    });
  });

  it("reports the initial identity and its explicit sign-out", async () => {
    const onAuthenticationChange = vi.fn();
    const onIdentityEnd = vi.fn();
    clerkBrowser.signOut.mockImplementationOnce(async () => {
      clerkBrowser.user = null;
    });
    createPlayerController({ onAuthenticationChange, onIdentityEnd });

    await vi.waitFor(() => {
      expect(onAuthenticationChange).toHaveBeenCalledWith(true);
    });
    /** @type {HTMLButtonElement} */ (
      document.getElementById("player-sign-out")
    ).click();

    await vi.waitFor(() => {
      expect(onAuthenticationChange).toHaveBeenLastCalledWith(false);
      expect(onIdentityEnd).toHaveBeenCalledOnce();
    });
  });

  it("warns before signing out when an offline result is unverified", async () => {
    const onAuthenticationChange = vi.fn();
    const onIdentityEnd = vi.fn();
    localStorage.setItem(
      "echo-maze:offline-run-record:v1",
      JSON.stringify({ verification: "unverified", outcome: "won" })
    );
    const originalConfirm = globalThis.confirm;
    const confirm = vi.fn(() => false);
    globalThis.confirm = confirm;
    try {
      createPlayerController({ onAuthenticationChange, onIdentityEnd });
      await vi.waitFor(() => {
        expect(onAuthenticationChange).toHaveBeenCalledWith(true);
      });
      /** @type {HTMLButtonElement} */ (
        document.getElementById("player-sign-out")
      ).click();

      await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
      expect(clerkBrowser.signOut).not.toHaveBeenCalled();
      expect(onIdentityEnd).not.toHaveBeenCalled();
    } finally {
      globalThis.confirm = originalConfirm;
    }
  });

  it("reports when Clerk removes the active account identity", async () => {
    const onAuthenticationChange = vi.fn();
    /** @type {(value?: unknown) => void} */
    let releaseIdentityEnd = () => {};
    const onIdentityEnd = vi.fn(
      () =>
        new Promise((resolve) => {
          releaseIdentityEnd = resolve;
        })
    );
    createPlayerController({ onAuthenticationChange, onIdentityEnd });
    await vi.waitFor(() => {
      expect(onAuthenticationChange).toHaveBeenCalledWith(true);
    });

    clerkBrowser.user = null;
    clerkOnChange();

    await vi.waitFor(() => expect(onIdentityEnd).toHaveBeenCalledOnce());
    expect(onAuthenticationChange).toHaveBeenLastCalledWith(true);
    releaseIdentityEnd();
    await vi.waitFor(() => {
      expect(onAuthenticationChange).toHaveBeenLastCalledWith(false);
      expect(onIdentityEnd).toHaveBeenCalledOnce();
    });
  });

  it("closes the required first-login dialog after a successful save", async () => {
    createPlayerController();
    const dialog = /** @type {HTMLDialogElement} */ (
      document.getElementById("player-dialog")
    );
    const form = /** @type {HTMLFormElement} */ (
      document.getElementById("player-form")
    );
    const username = /** @type {HTMLInputElement} */ (
      document.getElementById("player-username")
    );

    await vi.waitFor(() => expect(dialog.open).toBe(true));
    username.value = profile.username;
    form.dispatchEvent(
      new SubmitEvent("submit", { bubbles: true, cancelable: true })
    );

    await vi.waitFor(() => {
      expect(client.saveProfile).toHaveBeenCalledOnce();
      expect(dialog.open).toBe(false);
    });
  });

  it("delegates one stable id to the authenticated admission client", async () => {
    const controller = createPlayerController();

    await expect(
      controller.authorizeRun({
        runId: "access_01J1MOSSWATCH",
        seed: "MOSS-WATCH-11",
        levelId: "trail-scout",
        labyrinthNumber: 4,
        rulesetRevision: "classic-v1"
      })
    ).resolves.toMatchObject({
      allowed: true,
      freeRunsRemaining: 2
    });
    expect(client.authorizeRun).toHaveBeenCalledWith({
      runId: "access_01J1MOSSWATCH",
      seed: "MOSS-WATCH-11",
      levelId: "trail-scout",
      labyrinthNumber: 4,
      rulesetRevision: "classic-v1"
    });
  });

  it("delegates the device-bound Offline Continuity receipt request", async () => {
    const controller = createPlayerController();
    const run = {
      runId: "access_01J1MOSSWATCH",
      seed: "MOSS-WATCH-11",
      levelId: "trail-scout",
      labyrinthNumber: 4,
      rulesetRevision: "classic-v1",
      questId: "quest_ii_player_controller_123"
    };

    await expect(
      controller.issueOfflineReceipt(run, "installation_nonce_01MOSS")
    ).resolves.toMatchObject({ receipt: expect.any(Object) });
    expect(client.issueOfflineReceipt).toHaveBeenCalledWith(
      run,
      "installation_nonce_01MOSS"
    );
  });

  it("reads the server-owned enforcement state", async () => {
    const controller = createPlayerController();

    await expect(controller.getRunAccessConfig()).resolves.toEqual({
      enforcementEnabled: false
    });
    expect(client.getRunAccessConfig).toHaveBeenCalledOnce();
  });

  it("reads the authenticated allowance status", async () => {
    const controller = createPlayerController();

    await expect(controller.getRunAccess()).resolves.toEqual({
      freeRunsRemaining: 3,
      state: "free"
    });
    expect(client.getRunAccess).toHaveBeenCalledOnce();
  });

  it.each(["save", "daily", "load"])("ignores a late %s response after an account switch", async (operation) => {
    let finish = /** @type {() => void} */ (() => {});
    /** @type {Promise<{ profile: typeof profile }>} */
    const late = new Promise((resolve) => {
      finish = () => resolve({ profile });
    });
    if (operation === "load") client.getProfile.mockReturnValueOnce(late);
    const controller = createPlayerController();
    await vi.waitFor(() => expect(client.getProfile).toHaveBeenCalledOnce());
    let daily;
    if (operation === "save") {
      client.saveProfile.mockReturnValueOnce(late);
      document.getElementById("player-form")?.dispatchEvent(new Event("submit", { cancelable: true }));
      expect(client.saveProfile).toHaveBeenCalledOnce();
    } else if (operation === "daily") {
      client.getProfile.mockReturnValueOnce(late);
      daily = controller.submitVerifiedDaily({ idempotencyKey: "daily_01J1MOSSWATCH" });
      await vi.waitFor(() => expect(client.getProfile).toHaveBeenCalledTimes(2));
    }
    client.getProfile.mockResolvedValue({ profile: { ...profile, username: "Fern" } });
    clerkBrowser.user = { id: "user_other" };
    if (operation === "save") {
      clerkOnChange();
      await vi.waitFor(() => expect(document.getElementById("player-name")?.textContent).toBe("Fern"));
    }
    finish();
    await daily;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(client.submitVerifiedDaily).not.toHaveBeenCalled();
    expect(document.getElementById("player-name")?.textContent).not.toBe("Moss Runner");
  });

  it("cancels Daily submission if Clerk changes before the auth queue starts", async () => {
    client.getProfile.mockResolvedValue({ profile });
    const controller = createPlayerController();
    await vi.waitFor(() => expect(document.getElementById("player-name")?.textContent).toBe("Moss Runner"));
    const daily = controller.submitVerifiedDaily({ idempotencyKey: "daily_01J1MOSSWATCH" });
    clerkBrowser.user = { id: "user_other" };
    expect(await daily).toEqual({ state: "signed-out" });
    expect(client.submitVerifiedDaily).not.toHaveBeenCalled();
  });

  it("discards a verified Daily response after an account switch", async () => {
    client.getProfile.mockResolvedValue({ profile });
    const controller = createPlayerController();
    await vi.waitFor(() => expect(document.getElementById("player-name")?.textContent).toBe("Moss Runner"));
    client.submitVerifiedDaily.mockImplementationOnce(async () => {
      clerkBrowser.user = { id: "user_other" };
      return { verification: "verified-replay-v1", bestResult: "created", improved: true };
    });
    expect(await controller.submitVerifiedDaily({})).toEqual({ state: "signed-out" });
  });

  it("distinguishes a failed Daily profile lookup from a missing profile", async () => {
    const controller = createPlayerController();
    await vi.waitFor(() => expect(client.getProfile).toHaveBeenCalledOnce());
    client.getProfile.mockRejectedValue(new Error("offline"));
    expect(await controller.submitVerifiedDaily({})).toMatchObject({ state: "network-failure" });
    expect(client.submitVerifiedDaily).not.toHaveBeenCalled();
  });

  it("verifies Daily when Clerk restores the initial session", async () => {
    clerkBrowser.user = null;
    clerkBrowser.initialize.mockImplementationOnce(async () => {
      clerkBrowser.user = { id: "user_123" };
      return true;
    });
    client.getProfile.mockResolvedValue({ profile });
    const controller = createPlayerController();
    expect(await controller.submitVerifiedDaily({})).toMatchObject({ state: "verified" });
  });

  it("releases Save when a transient account switch hides the response", async () => {
    client.getProfile.mockResolvedValue({ profile });
    const controller = createPlayerController();
    await vi.waitFor(() => expect(document.getElementById("player-name")?.textContent).toBe("Moss Runner"));
    client.saveProfile.mockImplementationOnce(async () => {
      clerkBrowser.user = { id: "user_other" };
      return { profile };
    });
    document.getElementById("player-form")?.dispatchEvent(new Event("submit", { cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    clerkBrowser.user = { id: "user_123" };
    await controller.isAuthenticated();
    expect(document.getElementById("player-save")).toMatchObject({ disabled: false });
  });

  it("loads the public Daily board and verifies an authenticated Profile result", async () => {
    client.getProfile.mockResolvedValue({ profile });
    const controller = createPlayerController();
    await vi.waitFor(() =>
      expect(document.getElementById("player-name")?.textContent).toBe(
        "Moss Runner"
      )
    );
    const submission = { idempotencyKey: "daily_01J1MOSSWATCH" };

    await expect(controller.getVerifiedDailyLeaderboard()).resolves.toEqual({
      date: "2026-07-26",
      entries: []
    });
    await expect(
      controller.submitVerifiedDaily(submission)
    ).resolves.toMatchObject({
      state: "verified",
      verification: "verified-replay-v1",
      bestResult: "created",
      improved: true
    });
    expect(client.submitVerifiedDaily).toHaveBeenCalledWith(submission);
  });

  it("keeps Guest Daily submissions casual without calling the verified route", async () => {
    clerkBrowser.user = null;
    const controller = createPlayerController();

    await expect(
      controller.submitVerifiedDaily({
        idempotencyKey: "daily_01J1MOSSWATCH"
      })
    ).resolves.toEqual({ state: "signed-out" });
    expect(client.submitVerifiedDaily).not.toHaveBeenCalled();
  });

  it("requires a Player Profile before submitting a verified Daily result", async () => {
    const controller = createPlayerController();
    await vi.waitFor(() => expect(client.getProfile).toHaveBeenCalledOnce());
    client.getProfile.mockResolvedValueOnce({ profile: null });

    await expect(
      controller.submitVerifiedDaily({
        idempotencyKey: "daily_01J1MOSSWATCH"
      })
    ).resolves.toEqual({ state: "profile-required" });
    expect(client.submitVerifiedDaily).not.toHaveBeenCalled();
  });

  it("distinguishes rejected replays from unavailable verification", async () => {
    client.getProfile.mockResolvedValue({ profile });
    const controller = createPlayerController();
    await vi.waitFor(() =>
      expect(document.getElementById("player-name")?.textContent).toBe(
        "Moss Runner"
      )
    );
    client.submitVerifiedDaily
      .mockRejectedValueOnce(
        Object.assign(new Error("Replay result does not match the claim."), {
          status: 409
        })
      )
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(
        Object.assign(new Error("Sign in again."), { status: 401 })
      )
      .mockRejectedValueOnce(
        Object.assign(new Error("Service unavailable."), { status: 503 })
      );
    const submission = { idempotencyKey: "daily_01J1MOSSWATCH" };

    await expect(
      controller.submitVerifiedDaily(submission)
    ).resolves.toEqual({
      state: "rejected",
      message: "Replay result does not match the claim."
    });
    await expect(
      controller.submitVerifiedDaily(submission)
    ).resolves.toEqual({
      state: "network-failure",
      message: "offline"
    });
    await expect(
      controller.submitVerifiedDaily(submission)
    ).resolves.toEqual({
      state: "signed-out",
      message: "Sign in again."
    });
    await expect(
      controller.submitVerifiedDaily(submission)
    ).resolves.toEqual({
      state: "unavailable",
      message: "Service unavailable."
    });
  });

  it("retries a pending authenticated Journal clear after reconnect", async () => {
    client.clearLearningJournal
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce();
    const controller = createPlayerController();
    await vi.waitFor(() =>
      expect(client.getLearningJournal).toHaveBeenCalledOnce()
    );

    controller.clearLanternJournal();
    await vi.waitFor(() =>
      expect(client.clearLearningJournal).toHaveBeenCalledOnce()
    );

    await controller.retryLanternJournalSync();

    expect(client.clearLearningJournal).toHaveBeenCalledTimes(2);
  });

  it("initializes Clerk before reading and saving Cloud Quest Progress", async () => {
    const controller = createPlayerController();
    const progress = { questId: "quest_cloud_123" };

    await expect(controller.getCloudQuestProgress()).resolves.toEqual({
      record: null
    });
    await controller.saveCloudQuestProgress(progress, 0);

    expect(clerkBrowser.initialize).toHaveBeenCalled();
    expect(client.getQuestProgress).toHaveBeenCalledOnce();
    expect(client.saveQuestProgress).toHaveBeenCalledWith(progress, 0);
  });

  it("initializes Clerk before creating authenticated Checkout", async () => {
    const controller = createPlayerController();

    await controller.createLifetimeCheckout();

    expect(clerkBrowser.initialize).toHaveBeenCalled();
    expect(
      clerkBrowser.initialize.mock.invocationCallOrder[0]
    ).toBeLessThan(
      client.createLifetimeCheckout.mock.invocationCallOrder[0]
    );
  });

  it("re-enables auth and syncs account state when a later cloud call succeeds after initial failure (4732976830)", async () => {
    clerkBrowser.initialize
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    clerkBrowser.user = { id: "user_recovered" };
    const onAuthenticationChange = vi.fn();
    const controller = createPlayerController({ onAuthenticationChange });

    await vi.waitFor(() => {
      const authBtn = /** @type {HTMLButtonElement} */ (
        document.getElementById("player-auth-button")
      );
      expect(authBtn.disabled).toBe(true);
      expect(authBtn.textContent).toBe("Sign-in unavailable");
    });
    expect(controller.auth()).toBe(false);

    await controller.getCloudQuestProgress();

    const authBtn = /** @type {HTMLButtonElement} */ (
      document.getElementById("player-auth-button")
    );
    expect(controller.auth()).toBe(true);
    expect(authBtn.hidden).toBe(true);
    expect(authBtn.disabled).toBe(false);
    expect(onAuthenticationChange).toHaveBeenCalledWith(true);
  });

  it("wraps localStorage safely when creating getClassroomId under restricted storage (C3 watch)", async () => {
    const spy = vi.spyOn(globalThis, "localStorage", "get").mockImplementation(() => {
      throw new Error("SecurityError: storage denied");
    });
    try {
      expect(() => createPlayerController()).not.toThrow();
      const options = createPlayerApiClient.mock.calls.at(-1)?.[0];
      expect(() => options?.getClassroomId?.()).not.toThrow();
      expect(options?.getClassroomId?.()).toBeNull();
      await vi.waitFor(() => expect(client.getProfile).toHaveBeenCalledOnce());
    } finally {
      spy.mockRestore();
    }
  });

  it("serializes ensureClerkAvailable with syncAuthenticatedPlayer so authorizeRun and submitEscapedRun never race getProfile", async () => {
    /** @type {(value: { profile: typeof profile | null }) => void} */
    let resolveProfile = () => {};
    client.getProfile.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveProfile = resolve;
        })
    );
    clerkBrowser.initialize.mockResolvedValue(true);

    const controller = createPlayerController();
    const authPromise = controller.authorizeRun({
      runId: "access_01J1MOSSWATCH",
      seed: "MOSS-WATCH-11",
      levelId: "trail-scout",
      labyrinthNumber: 4,
      rulesetRevision: "classic-v1"
    });
    const submitPromise = controller.submitEscapedRun(
      {
        runId: "access_01J1MOSSWATCH",
        seed: "MOSS-WATCH-11",
        moves: 1,
        elapsedMs: 100,
        score: 100,
        wardensDefeated: 0,
        echoesCollected: 1,
        atlasRegionId: "foundation",
        rulesetRevision: "classic-v1",
        actionLog: { version: 2, actions: [{ type: "move", direction: "right", elapsedMs: 100 }] }
      },
      "trail-scout",
      4
    );

    await vi.waitFor(() => expect(client.getProfile).toHaveBeenCalledTimes(1));
    expect(client.authorizeRun).not.toHaveBeenCalled();
    expect(client.submitScore).not.toHaveBeenCalled();

    resolveProfile({ profile });
    await Promise.all([authPromise, submitPromise]);

    expect(client.getProfile).toHaveBeenCalledTimes(1);
    expect(client.authorizeRun).toHaveBeenCalledTimes(1);
    expect(client.submitScore).toHaveBeenCalledTimes(1);
  });

  it("settles signOut without deadlocking when clerkBrowser.signOut awaits onChange (Engine 2 P1)", async () => {
    client.getProfile.mockResolvedValue({ profile });
    const onAuthenticationChange = vi.fn();
    const controller = createPlayerController({ onAuthenticationChange });
    await vi.waitFor(() =>
      expect(document.getElementById("player-name")?.textContent).toBe("Moss Runner")
    );

    clerkBrowser.signOut.mockImplementationOnce(async () => {
      clerkBrowser.user = null;
      await clerkOnChange();
    });

    /** @type {HTMLButtonElement | null} */
    const signOutBtn = document.querySelector("#player-sign-out");
    signOutBtn?.click();

    await vi.waitFor(() => expect(onAuthenticationChange).toHaveBeenLastCalledWith(false));
    await expect(
      controller.authorizeRun({
        runId: "access_01J1MOSSWATCH",
        seed: "MOSS-WATCH-11",
        levelId: "trail-scout",
        labyrinthNumber: 4,
        rulesetRevision: "classic-v1"
      })
    ).resolves.toMatchObject({ allowed: true });
  });

  it("retries profile sync in ensureClerkAvailable after a transient getProfile failure before submitEscapedRun (Engine 1 Medium)", async () => {
    client.getProfile
      .mockRejectedValueOnce(new Error("transient outage"))
      .mockResolvedValue({ profile });
    const controller = createPlayerController();

    await vi.waitFor(() =>
      expect(document.getElementById("player-form-status")?.textContent).toBe(
        "transient outage"
      )
    );

    await controller.submitEscapedRun(
      {
        runId: "access_01J1MOSSWATCH",
        seed: "MOSS-WATCH-11",
        moves: 1,
        elapsedMs: 100,
        score: 100,
        wardensDefeated: 0,
        echoesCollected: 1,
        atlasRegionId: "foundation",
        rulesetRevision: "classic-v1",
        actionLog: { version: 2, actions: [{ type: "move", direction: "right", elapsedMs: 100 }] }
      },
      "trail-scout",
      4
    );

    expect(client.getProfile).toHaveBeenCalledTimes(2);
    expect(client.submitScore).toHaveBeenCalledTimes(1);
  });

  it("rejects guest-tagged escape payload even if Clerk signs in concurrently during submitEscapedRun (4733483131)", async () => {
    clerkBrowser.user = null;
    client.getProfile.mockResolvedValue({ profile });
    const controller = createPlayerController();
    await expect(controller.isAuthenticated()).resolves.toBe(false);

    clerkBrowser.initialize.mockImplementationOnce(async () => {
      clerkBrowser.user = { id: "user_123" };
      return true;
    });

    await controller.submitEscapedRun(
      {
        runId: "run_guest_escape_1234",
        seed: "MOSS-WATCH-11",
        moves: 1,
        elapsedMs: 100,
        score: 100,
        wardensDefeated: 0,
        echoesCollected: 1,
        atlasRegionId: "foundation",
        rulesetRevision: "classic-v1",
        replayOwnerId: "guest-replay",
        actionLog: { version: 2, actions: [{ type: "move", direction: "right", elapsedMs: 100 }] }
      },
      "trail-scout",
      4
    );

    expect(client.submitScore).not.toHaveBeenCalled();
  });

  it("keeps saved profile intact when a slow getProfile resolves null after saveProfile (4733483136)", async () => {
    /** @type {(value: { profile: typeof profile | null }) => void} */
    let resolveProfile = () => {};
    client.getProfile.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveProfile = resolve;
        })
    );
    const controller = createPlayerController();
    await vi.waitFor(() => expect(client.getProfile).toHaveBeenCalledTimes(1));

    /** @type {HTMLInputElement} */
    const usernameInput = /** @type {HTMLInputElement} */ (
      document.getElementById("player-username")
    );
    usernameInput.value = "Moss Runner";
    /** @type {HTMLFormElement} */
    const form = /** @type {HTMLFormElement} */ (
      document.getElementById("player-form")
    );
    form.dispatchEvent(new Event("submit", { cancelable: true }));

    await vi.waitFor(() =>
      expect(document.getElementById("player-form-status")?.textContent).toBe(
        "Profile saved."
      )
    );
    expect(document.getElementById("player-name")?.textContent).toBe("Moss Runner");

    resolveProfile({ profile: null });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(document.getElementById("player-name")?.textContent).toBe("Moss Runner");
    expect(document.getElementById("player-form-status")?.textContent).toBe(
      "Profile saved."
    );
    const dialog = /** @type {HTMLDialogElement} */ (
      document.getElementById("player-dialog")
    );
    expect(dialog.open).toBe(false);

    await controller.submitEscapedRun(
      {
        runId: "access_01J1MOSSWATCH",
        seed: "MOSS-WATCH-11",
        moves: 1,
        elapsedMs: 100,
        score: 100,
        wardensDefeated: 0,
        echoesCollected: 1,
        atlasRegionId: "foundation",
        rulesetRevision: "classic-v1",
        replayOwnerId: "user_123",
        actionLog: { version: 2, actions: [{ type: "move", direction: "right", elapsedMs: 100 }] }
      },
      "trail-scout",
      4
    );
    expect(client.submitScore).toHaveBeenCalledTimes(1);
  });

  const scorePayload = {
    runId: "access_01J1MOSSWATCH", seed: "MOSS-WATCH-11", moves: 1, elapsedMs: 100,
    score: 100, wardensDefeated: 0, echoesCollected: 1, atlasRegionId: "foundation",
    rulesetRevision: "classic-v1", replayOwnerId: "user_123",
    actionLog: /** @type {import("../src/game/run-action-log-v2.js").RunActionLogV2} */ ({
      version: 2, actions: [{ type: "move", direction: "right", elapsedMs: 100 }]
    })
  };

  it.each(["success", "failure"])("ignores score %s after an account switch", async outcome => {
    client.getProfile.mockResolvedValue({ profile });
    const controller = createPlayerController();
    await vi.waitFor(() => expect(document.getElementById("player-name")?.textContent).toBe("Moss Runner"));
    client.submitScore.mockImplementationOnce(async () => {
      clerkBrowser.user = { id: "user_other" };
      if (outcome === "failure") throw new Error("Previous account");
      return {};
    });
    const status = document.getElementById("player-form-status")?.textContent;
    expect(await controller.submitEscapedRun(scorePayload, "trail-scout", 4)).toBeNull();
    expect(document.getElementById("player-form-status")?.textContent).toBe(status);
  });

  it("returns refusal notices for client-outdated and run-grant-missing on submitEscapedRun (V1 PR 3)", async () => {
    client.getProfile.mockResolvedValue({ profile });
    const controller = createPlayerController();
    await vi.waitFor(() =>
      expect(document.getElementById("player-name")?.textContent).toBe("Moss Runner")
    );

    client.submitScore.mockRejectedValueOnce(
      Object.assign(new Error("Reload this page to update the game client."), {
        status: 400,
        body: { code: "client-outdated" }
      })
    );
    await expect(
      controller.submitEscapedRun(scorePayload, "trail-scout", 4)
    ).resolves.toEqual({
      submitted: false,
      code: "client-outdated",
      message: "Reload this page to update the game client and submit your score."
    });
    expect(document.getElementById("player-form-status")?.textContent).toBe(
      "Reload this page to update the game client and submit your score."
    );

    client.submitScore.mockRejectedValueOnce(
      Object.assign(new Error("Missing grant."), {
        status: 403,
        body: { code: "run-grant-missing" }
      })
    );
    await expect(
      controller.submitEscapedRun(scorePayload, "trail-scout", 4)
    ).resolves.toEqual({
      submitted: false,
      code: "run-grant-missing",
      message: "Score submission requires a valid Run Grant. Start a fresh Run."
    });
  });

  it("preserves user-typed profile inputs when background sync finds profile null while dialog is open (PR #348 Low)", async () => {
    client.getProfile.mockResolvedValue({ profile: null });
    const controller = createPlayerController();
    await vi.waitFor(() =>
      expect(
        /** @type {HTMLDialogElement} */ (document.getElementById("player-dialog")).open
      ).toBe(true)
    );

    const usernameInput = /** @type {HTMLInputElement} */ (
      document.getElementById("player-username")
    );
    usernameInput.value = "Typed Explorer";

    clerkOnChange();
    await vi.waitFor(() => expect(client.getProfile).toHaveBeenCalledTimes(1));
    await controller.isAuthenticated();

    expect(usernameInput.value).toBe("Typed Explorer");
  });

  it("catches clerkBrowser.signOut rejections, guards dialog close on profileRequired, and resets loading in finally (PR #348 Low)", async () => {
    client.getProfile
      .mockResolvedValueOnce({ profile })
      .mockRejectedValueOnce(new Error("outage"));
    createPlayerController();
    await vi.waitFor(() =>
      expect(document.getElementById("player-name")?.textContent).toBe("Moss Runner")
    );

    const dialog = /** @type {HTMLDialogElement} */ (
      document.getElementById("player-dialog")
    );
    dialog.showModal();
    clerkBrowser.signOut.mockRejectedValueOnce(new Error("Clerk sign-out offline"));
    /** @type {HTMLButtonElement} */ (document.getElementById("player-sign-out")).click();
    await vi.waitFor(() =>
      expect(document.getElementById("player-form-status")?.textContent).toBe(
        "Clerk sign-out offline"
      )
    );
    expect(dialog.open).toBe(true);

    clerkBrowser.user = { id: "user_other" };
    clerkOnChange();
    await vi.waitFor(() =>
      expect(document.getElementById("player-form-status")?.textContent).toBe("outage")
    );
    expect(document.getElementById("player-name")?.textContent).toBe("New Explorer");
  });
});
