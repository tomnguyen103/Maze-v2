// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  document.body.innerHTML = "";
  vi.resetModules();
  vi.doUnmock("../src/game/quest-atlas.js");
  vi.doUnmock("../src/game/quest-atlas.js?retry=1");
  vi.doUnmock("../src/game/quest-atlas-view.js");
  vi.doUnmock("../src/game/run-replay-view.js");
  vi.doUnmock("../src/player/access-settings-continuity.js");
  vi.doUnmock("../src/player/access-settings-continuity.js?retry=1");
});

describe("Quest Atlas projection retry", () => {
  /** @param {boolean} projectionFails */
  async function load(projectionFails) {
    vi.resetModules();
    const retryLoaded = vi.fn();
    vi.doMock("../src/game/quest-atlas-view.js", () => ({
      createQuestAtlasView: () => ({ show: vi.fn() })
    }));
    vi.doMock("../src/game/quest-atlas.js", () => {
      if (projectionFails) throw new Error("chunk failed");
      return { projectAtlas: async () => ({}) };
    });
    vi.doMock("../src/game/quest-atlas.js?retry=1", () => {
      retryLoaded();
      return { projectAtlas: async () => ({}) };
    });
    const { showQuestAtlas } = await import(
      "../src/game/shell/quest-atlas-opener.js"
    );
    const deps = {
      getRun: () => ({ status: "paused" }),
      getRunRecords: () => [],
      getQuestProgress: () => ({}),
      togglePause: vi.fn(),
      announce: vi.fn(),
      openRunReplay: vi.fn(),
      openWorkshop: vi.fn()
    };
    return { showQuestAtlas, deps, retryLoaded };
  }

  it("keeps the first-try import after a successful projection import", async () => {
    const { showQuestAtlas, deps, retryLoaded } = await load(false);
    const trigger = /** @type {HTMLElement} */ ({});
    await showQuestAtlas(deps, trigger);
    await showQuestAtlas(deps, trigger);
    expect(retryLoaded).not.toHaveBeenCalled();
    expect(deps.announce).not.toHaveBeenCalled();
  });

  it("switches to the retry chunk only after the import fails", async () => {
    const { showQuestAtlas, deps, retryLoaded } = await load(true);
    const trigger = /** @type {HTMLElement} */ ({});
    await showQuestAtlas(deps, trigger);
    expect(deps.announce).toHaveBeenCalledTimes(1);
    expect(retryLoaded).not.toHaveBeenCalled();
    await showQuestAtlas(deps, trigger);
    expect(retryLoaded).toHaveBeenCalledTimes(1);
  });
});

describe("Run Replay opener", () => {
  it("keeps the accepted request's resume flag when a second request is ignored", async () => {
    vi.resetModules();
    /** @type {() => void} */
    let onClose = () => {};
    /** @type {(value: unknown) => void} */
    let release = () => {};
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    vi.doMock("../src/game/run-replay-view.js", async () => {
      await gate;
      return {
        createRunReplayView: (/** @type {{ onClose: () => void }} */ hooks) => {
          onClose = hooks.onClose;
          return { show: vi.fn() };
        }
      };
    });
    const { openRunReplay } = await import(
      "../src/game/shell/run-replay-opener.js"
    );
    const togglePause = vi.fn();
    const deps = {
      getRun: () => ({ status: "paused" }),
      togglePause,
      announce: vi.fn()
    };
    const trigger = /** @type {HTMLElement} */ ({});
    const first = openRunReplay(deps, { replay: {} }, trigger, true);
    await openRunReplay(deps, { replay: {} }, trigger, false);
    release(undefined);
    await first;
    onClose();
    expect(togglePause).toHaveBeenCalledTimes(1);
  });
});

describe("Workshop opener", () => {
  it("does nothing when the Journal closed before a Journal request starts", async () => {
    vi.resetModules();
    const { openWorkshop } = await import(
      "../src/game/shell/workshop-opener.js"
    );
    const setReopenJournal = vi.fn();
    const deps = {
      getRun: () => ({ status: "active" }),
      togglePause: vi.fn(),
      announce: vi.fn(),
      journalDialog: { open: false, dataset: {}, close: vi.fn() },
      practiceDialog: { open: false },
      workshopButton: {},
      setReopenJournal,
      openLanternJournal: vi.fn(),
      showQuestAtlas: vi.fn(),
      recordLearningOutcome: vi.fn()
    };
    await openWorkshop(/** @type {any} */ (deps), {
      origin: "journal",
      difficultyBand: "bright",
      trigger: /** @type {HTMLElement} */ ({})
    });
    expect(setReopenJournal).not.toHaveBeenCalled();
    expect(deps.openLanternJournal).not.toHaveBeenCalled();
    expect(deps.announce).not.toHaveBeenCalled();
  });
});

describe("S0 Access Settings continuity lazy save and retry", () => {
  function mountSettingsDialog() {
    document.body.innerHTML = `
      <button id="settings-trigger" type="button">Settings</button>
      <dialog id="access-settings-dialog" aria-labelledby="access-settings-title">
        <h2 id="access-settings-title" tabindex="-1">Explorer Access Settings</h2>
        <form id="access-settings-form">
          <input id="access-high-contrast" name="highContrast" type="checkbox" />
          <input id="access-large-marks" name="largeMarks" type="checkbox" />
          <input id="access-reader-type" name="readerFriendlyQuestions" type="checkbox" />
          <input id="access-reduced-effects" name="reducedEffects" type="checkbox" />
          <input id="access-trail-compass" name="trailCompassEnabled" type="checkbox" />
          <select id="access-narration-pace" name="narrationPace">
            <option value="standard">Standard</option>
          </select>
          <button id="access-quiet-expedition" type="button">Use Quiet Expedition</button>
          <p id="access-settings-status"></p>
          <button id="access-settings-reset" type="button">Reset</button>
          <button id="access-settings-save" type="submit">Save settings</button>
          <button id="access-settings-close" type="button">Cancel</button>
        </form>
      </dialog>
    `;
    const dialog = /** @type {HTMLDialogElement} */ (
      document.getElementById("access-settings-dialog")
    );
    dialog.showModal = vi.fn(() => {
      dialog.open = true;
    });
    dialog.close = vi.fn(() => {
      dialog.open = false;
    });
    return dialog;
  }

  it("shows the saving wait state while the continuity chunk import is pending", async () => {
    vi.resetModules();
    const dialog = mountSettingsDialog();
    /** @type {(value: unknown) => void} */
    let release = () => {};
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const save = vi.fn(async (settings) => ({
      settings,
      close: true,
      synced: false,
      conflict: false,
      message: "Explorer Access Settings saved on this device."
    }));
    vi.doMock("../src/player/access-settings-continuity.js", async () => {
      await gate;
      return {
        createAccessSettingsContinuity: () => ({
          save,
          selectUser: vi.fn()
        })
      };
    });
    const { createAccessSettingsView } = await import(
      "../src/player/access-settings-view.js"
    );
    /** @type {ReturnType<typeof save> | null} */
    let continuityPromise = null;
    const view = createAccessSettingsView({
      onSave: async (settings) => {
        continuityPromise ??= import(
          "../src/player/access-settings-continuity.js"
        ).then(({ createAccessSettingsContinuity }) =>
          createAccessSettingsContinuity({
            client: {
              getAccessSettings: async () => ({ record: null }),
              saveAccessSettings: async () => ({ record: null })
            }
          }).save(settings)
        );
        return continuityPromise;
      }
    });
    view.show(
      /** @type {HTMLElement} */ (document.getElementById("settings-trigger"))
    );
    document.getElementById("access-settings-form")?.dispatchEvent(
      new SubmitEvent("submit", { bubbles: true, cancelable: true })
    );

    expect(document.getElementById("access-settings-status")?.textContent).toBe(
      "Saving settings…"
    );
    expect(dialog.close).not.toHaveBeenCalled();

    release(undefined);
    await vi.waitFor(() => expect(dialog.close).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("keeps the dialog open with a retry notice when continuity fails, then retries ?retry=1", async () => {
    vi.resetModules();
    const dialog = mountSettingsDialog();
    const retryLoaded = vi.fn();
    vi.doMock("../src/player/access-settings-continuity.js", () => {
      throw new Error("chunk failed");
    });
    vi.doMock("../src/player/access-settings-continuity.js?retry=1", () => {
      retryLoaded();
      return {
        createAccessSettingsContinuity: () => ({
          save: async (/** @type {unknown} */ settings) => ({
            settings,
            close: true,
            synced: false,
            conflict: false,
            message: "Explorer Access Settings saved on this device."
          }),
          selectUser: vi.fn()
        })
      };
    });
    const { createAccessSettingsView } = await import(
      "../src/player/access-settings-view.js"
    );
    let retried = false;
    const loadContinuity = async () => {
      const attempt = retried;
      retried = true;
      try {
        const mod = attempt
          ? await import(
              // @ts-expect-error Vite treats the query as a distinct retry chunk.
              "../src/player/access-settings-continuity.js?retry=1"
            )
          : await import("../src/player/access-settings-continuity.js");
        return mod.createAccessSettingsContinuity({
          client: {
            getAccessSettings: async () => ({ record: null }),
            saveAccessSettings: async () => ({ record: null })
          }
        });
      } catch {
        return null;
      }
    };
    const view = createAccessSettingsView({
      onSave: async (settings) => {
        const continuity = await loadContinuity();
        if (!continuity) {
          return {
            close: false,
            message: "Settings sync is unavailable. Try again."
          };
        }
        return continuity.save(settings);
      }
    });
    view.show(
      /** @type {HTMLElement} */ (document.getElementById("settings-trigger"))
    );
    document.getElementById("access-settings-form")?.dispatchEvent(
      new SubmitEvent("submit", { bubbles: true, cancelable: true })
    );

    await vi.waitFor(() =>
      expect(
        document.getElementById("access-settings-status")?.textContent
      ).toBe("Settings sync is unavailable. Try again.")
    );
    expect(dialog.close).not.toHaveBeenCalled();
    expect(retryLoaded).not.toHaveBeenCalled();

    document.getElementById("access-settings-form")?.dispatchEvent(
      new SubmitEvent("submit", { bubbles: true, cancelable: true })
    );
    await vi.waitFor(() => expect(dialog.close).toHaveBeenCalledTimes(1));
    expect(retryLoaded).toHaveBeenCalledTimes(1);
  });
});
