import { applyAccessSettings, loadAccessSettings } from "../../player/access-settings.js";
import { clearActiveRunLocator, saveActiveRunLocator } from "../active-run-locator.js";
import { clearPendingGuestDemo, markGuestDemoComplete, requiresDemoAccount } from "../demo-access.js";
import { loadQuestProgress } from "../quest-progress.js";
import { isAdmittedRunResume } from "../run-access.js";
import { hasRunReplayOwnerMismatch, loadRunRecords } from "../storage.js";
import { elements } from "./elements.js";
import { bestEscape, rulesetIdentityFromLocator } from "./helpers.js";
import {
  announce,
  clearPlaySeed,
  clearResultCard,
  closeDialogs,
  lazyShellView,
  loadShellWithFeedback,
  openDialog,
  showEvent,
  updateInterface
} from "./hud.js";
import {
  clearActiveRunRecoveryForIdentityChange,
  loadClassExpeditionPlay,
  prepareOfflineContinuity,
  renderOfflineContinuityFromDevice,
  syncTrailCompass
} from "./offline.js";
import { playerController } from "./player.js";
import { loadQuestContinuityController } from "./quest-sync-bridge.js";
import { startSharedRun, togglePause } from "./run-loop.js";
import { readRequired, shellState } from "./state.js";

/**
 * @type {{
 *   initializeRunEntry: (skipLifetimeReturn?: boolean) => Promise<void>,
 *   renderRunRecords: () => Promise<boolean>
 * }}
 */
const accessAuthHooks = {
  initializeRunEntry: async () => {},
  renderRunRecords: async () => false
};

/** @param {typeof accessAuthHooks} hooks */
function setAccessAuthHooks(hooks) {
  Object.assign(accessAuthHooks, hooks);
}

/** @type {ReturnType<typeof import("./lifetime-shell.js").createLifetimeShell> | null} */
let loadedLifetimeShell = null;

const createLoadedLifetimeShell = (
  /** @type {typeof import("./lifetime-shell.js")} */ {
    createLifetimeShell
  }
) => {
  const shell = createLifetimeShell({
    elements,
    shellState,
    playerController,
    rulesetIdentityFromLocator,
    announce,
    clearResultCard,
    closeDialogs,
    lazyShellView,
    openDialog,
    showEvent,
    startSharedRun,
    initializeRunEntry: (skipLifetimeReturn) =>
      accessAuthHooks.initializeRunEntry(skipLifetimeReturn)
  });
  loadedLifetimeShell = shell;
  return shell;
};

const loadLifetimeShell = lazyShellView(
  () => import("./lifetime-shell.js").then(createLoadedLifetimeShell),
  () =>
    import(
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      "./lifetime-shell.js?retry=1"
    ).then(createLoadedLifetimeShell),
  "Lifetime Membership"
);

async function resolveLifetimeReturn() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("checkout") && url.searchParams.get("membership") !== "open") {
    return true;
  }
  const shell = loadedLifetimeShell ?? (await loadLifetimeShell("; no Run was used"));
  if (!shell) {
    showEvent("Lifetime Membership is unavailable. Try again; no Run was used.");
    updateInterface();
    return false;
  }
  return await shell.resolveLifetimeReturn();
}

async function resumePendingRun() {
  const shell = loadedLifetimeShell ?? (await loadLifetimeShell());
  return shell ? await shell.resumePendingRun() : false;
}

/**
 * Serializes cloud settings user switches against save and auth transitions.
 *
 * @param {NonNullable<typeof shellState.loadedAccessSettingsContinuity>} continuity
 * @param {string} userId
 * @param {number} [authEpoch]
 */
function selectAccessSettingsUser(continuity, userId, authEpoch) {
  shellState.syncedAccessSettingsUserId = userId;
  const selectPromise = continuity
    .selectUser(userId)
    .then((record) => {
      if (authEpoch === shellState.accessSettingsAuthEpoch) {
        shellState.loadedAccessSettingsOpener?.replaceSavedSettings(record.settings);
      }
    })
    .finally(() => {
      if (shellState.accessSettingsSelectPromise === selectPromise) {
        shellState.accessSettingsSelectPromise = null;
      }
    });
  shellState.accessSettingsSelectPromise = selectPromise;
  return selectPromise;
}

/** @param {import("../../player/access-settings-view.js").AccessSettings} settings */
function renderAccessSettings(settings) {
  applyAccessSettings(settings);
  syncTrailCompass();
}

const createLoadedAccessSettingsContinuity = (
  /** @type {typeof import("../../player/access-settings-continuity.js")} */ {
    createAccessSettingsContinuity
  }
) =>
  createAccessSettingsContinuity({
    client: {
      getAccessSettings: () => playerController.getCloudAccessSettings(),
      saveAccessSettings: (settings, expectedRevision) =>
        playerController.saveCloudAccessSettings(settings, expectedRevision)
    },
    onApply: renderAccessSettings,
    onStatus: (message) => {
      if (message) {
        announce(message);
      }
    }
  });

const loadAccessSettingsContinuity = lazyShellView(
  () =>
    import("../../player/access-settings-continuity.js").then(
      createLoadedAccessSettingsContinuity
    ),
  () =>
    // @ts-expect-error Vite treats the query as a distinct retry chunk.
    import("../../player/access-settings-continuity.js?retry=1").then(
      createLoadedAccessSettingsContinuity
    ),
  "Explorer Access Settings sync"
);

const loadAccessSettingsOpener = lazyShellView(
  () => import("./access-settings-opener.js"),
  // @ts-expect-error Vite treats the query as a distinct retry chunk.
  () => import("./access-settings-opener.js?retry=1"),
  "Explorer Access Settings"
);

/** @param {{ runId: string, seed: string, levelId: string, labyrinthNumber: number } & Record<string, unknown>} locator */
async function authorizeRunLocator(locator) {
  const previousLocator = shellState.activeRunLocator;
  const resumingAdmittedRun = isAdmittedRunResume(previousLocator, locator);
  const startUserId = playerController.getAuthenticatedUserId();
  const pendingLocator = saveActiveRunLocator(
    /** @type {Parameters<typeof saveActiveRunLocator>[0]} */ ({
      ...locator,
      pending: !resumingAdmittedRun
    })
  );
  shellState.activeRunLocator = pendingLocator;
  let admitted = false;
  try {
    admitted = await canStartAnotherLabyrinth(locator, resumingAdmittedRun);
    return admitted;
  } finally {
    if (
      !admitted &&
      playerController.getAuthenticatedUserId() === startUserId &&
      shellState.activeRunLocator === pendingLocator
    ) {
      if (previousLocator) {
        shellState.activeRunLocator = saveActiveRunLocator(previousLocator);
      } else {
        shellState.activeRunLocator = null;
        clearActiveRunLocator();
      }
    }
  }
}

async function canOpenStartChoice() {
  if (
    !shellState.demoAccessPending ||
    !requiresDemoAccount(playerController.hasAuthenticatedUser())
  ) {
    shellState.demoAccessPending = false;
    return true;
  }
  const signedIn =
    playerController.hasAuthenticatedUser() ||
    await playerController.isAuthenticated();
  if (signedIn) {
    clearPendingGuestDemo();
    shellState.demoAccessPending = false;
    return true;
  }
  await showDemoAccountGate();
  return false;
}

/** @returns {false} */
function reportRunAccessCheckFailed() {
  announce("Run access could not be checked. Try again.");
  showEvent("Run access could not be checked. Your Run was not consumed.");
  return false;
}

/**
 * @param {{ runId: string, seed: string, levelId: string, labyrinthNumber: number, questId?: string }} locator
 * @param {boolean} [resumingAdmittedRun]
 */
async function canStartAnotherLabyrinth(locator, resumingAdmittedRun = false) {
  const classPlayLoading = loadClassExpeditionPlay();
  if (classPlayLoading) {
    // Class Runs are Classroom-sponsored and never offline: every start and
    // resume rechecks Membership and assignment through the Grant request.
    const classPlay = await classPlayLoading;
    if (!classPlay) {
      announce("Run access could not be checked. Try again.");
      return false;
    }
    const verdict = await classPlay.authorize(locator);
    if (verdict !== null) {
      return verdict === true;
    }
    // Stale flag: no live Class Expedition — Personal admission continues.
  }
  let config;
  try {
    config = await playerController.getRunAccessConfig();
  } catch {
    const signedIn =
      playerController.hasAuthenticatedUser() ||
      await playerController.isAuthenticated();
    if (!signedIn) {
      return canOpenStartChoice();
    }
    return reportRunAccessCheckFailed();
  }
  const signedIn =
    playerController.hasAuthenticatedUser() ||
    await playerController.isAuthenticated();
  if (shellState.demoAccessPending && !signedIn && requiresDemoAccount(false)) {
    await showDemoAccountGate();
    return false;
  }
  if (!signedIn) {
    if (!config.guestDemoEnforcementEnabled) {
      return canOpenStartChoice();
    }
    try {
      const access = await playerController.authorizeGuestRun(locator);
      if (access.allowed) {
        shellState.demoAccessPending = false;
        return true;
      }
      markGuestDemoComplete();
      shellState.demoAccessPending = true;
      await showDemoAccountGate();
      return false;
    } catch {
      // A temporary server failure must not strand a child at the entrance.
      // The local gate remains the fail-open floor until the server recovers.
      return canOpenStartChoice();
    }
  }
  if (!config.enforcementEnabled) {
    return canOpenStartChoice();
  }
  if (shellState.demoAccessPending) {
    clearPendingGuestDemo();
    shellState.demoAccessPending = false;
  }
  try {
    const accessBeforeStart = await playerController.getRunAccess();
    if (
      !resumingAdmittedRun &&
      accessBeforeStart.state === "free" &&
      accessBeforeStart.freeRunsRemaining === 1
    ) {
      const shell =
        loadedLifetimeShell ??
        (await loadShellWithFeedback(
          null,
          loadLifetimeShell,
          "Lifetime Membership",
          "; no Run was used"
        ));
      if (!shell || !(await shell.confirmLastFreeRun())) {
        return false;
      }
    }
    const access = await playerController.authorizeRun(locator);
    shellState.latestRunAccess = {
      freeRunsRemaining: Number(access.freeRunsRemaining ?? 0),
      state: String(access.state ?? "")
    };
    if (shellState.latestRunAccess.state === "free" && shellState.latestRunAccess.freeRunsRemaining <= 1) {
      // The last free Run confirms through the Lifetime view: import it while idle.
      (window.requestIdleCallback ?? setTimeout)(() =>
        import("../../player/lifetime-view.js").catch(() => {})
      );
    }
    if (access.allowed) {
      markGuestDemoComplete();
      void prepareOfflineContinuity(locator).catch(() => {});
      return true;
    }
    const shell =
      loadedLifetimeShell ??
      (await loadShellWithFeedback(null, loadLifetimeShell, "Lifetime Membership"));
    shell?.showRunAccessGate(access);
    return false;
  } catch {
    return reportRunAccessCheckFailed();
  }
}

async function showDemoAccountGate() {
  const shell = loadedLifetimeShell ?? (await loadLifetimeShell());
  shell?.showDemoAccountGate();
}

async function requestDemoAccount() {
  const shell = loadedLifetimeShell ?? (await loadLifetimeShell());
  await shell?.requestDemoAccount();
}

/** @param {boolean} signedIn */
function syncDemoAccountAction(signedIn) {
  if (shellState.activeDaily) {
    return;
  }
  if (!signedIn) {
    shellState.demoAccessPending = shellState.demoAccessPending || requiresDemoAccount(false);
    return;
  }
  if (elements.replay.dataset.resultAction !== "create-account") {
    return;
  }
  shellState.demoAccessPending = false;
  if (shellState.runResultState) {
    elements.resultDialog.dataset.resultState = shellState.runResultState;
  }
  const questComplete = shellState.questProgress.complete;
  elements.resultSummary.textContent = questComplete
    ? "Your account is ready. Begin a new Quest whenever you are ready."
    : "Your account is ready. Continue your Quest.";
  elements.replay.dataset.resultAction = questComplete ? "new-quest" : "continue";
  elements.replay.textContent = questComplete ? "New Quest" : "Continue Quest";
  elements.freshRun.hidden = questComplete;
}

/** @param {boolean} signedIn */
function handleAuthenticationChange(signedIn) {
  syncDemoAccountAction(signedIn);
  if (!signedIn) {
    clearPlaySeed();
  }
  if (elements.dailyDialog.open) {
    shellState.loadedDailyShell?.renderDailyBoardNote();
  }
  const userId = signedIn ? playerController.getAuthenticatedUserId() : null;
  if (!signedIn || userId !== shellState.previousAuthUserId) {
    shellState.deferredCloudQuest = null;
    shellState.questSyncAuthEpoch += 1;
    shellState.pendingQuestSyncEvent = null;
  }
  shellState.previousAuthUserId = userId;
  if (playerController.auth() && hasRunReplayOwnerMismatch(userId)) {
    void clearActiveRunRecoveryForIdentityChange().catch(() => {});
  }
  shellState.runRecords = loadRunRecords(undefined, userId);
  shellState.bestEscapeRecord = bestEscape(shellState.runRecords);
  if (elements.recordsDialog.open) {
    void accessAuthHooks.renderRunRecords();
  }
  const authEpoch = ++shellState.accessSettingsAuthEpoch;
  if (signedIn || shellState.loadedAccessSettingsContinuity) {
    void loadAccessSettingsContinuity().then((continuity) => {
      if (!continuity || authEpoch !== shellState.accessSettingsAuthEpoch) {
        return;
      }
      shellState.loadedAccessSettingsContinuity = continuity;
      return selectAccessSettingsUser(continuity, userId ?? "", authEpoch);
    });
  } else {
    shellState.syncedAccessSettingsUserId = "";
    const local = loadAccessSettings();
    renderAccessSettings(local);
    shellState.loadedAccessSettingsOpener?.replaceSavedSettings(local);
  }
  void loadQuestContinuityController().then((controller) => {
    if (!controller) {
      return false;
    }
    controller.setAuthenticated(userId);
    return userId ? controller.retry(loadQuestProgress()) : false;
  });
  void renderOfflineContinuityFromDevice();
}

function initAccessAuthListeners() {
  elements.settingsButton.addEventListener("click", async () => {
    const opener = await loadAccessSettingsOpener();
    shellState.loadedAccessSettingsOpener = opener ?? shellState.loadedAccessSettingsOpener;
    await opener?.openAccessSettings(
      {
        getRun: () => readRequired("run"),
        togglePause,
        announce,
        onLoadPending: (/** @type {boolean} */ pending) => {
          shellState.modalLoadCount = Math.max(
            0,
            shellState.modalLoadCount + (pending ? 1 : -1)
          );
          updateInterface();
        },
        onApply: renderAccessSettings,
        onSave: async (
          /** @type {import("../../player/access-settings-view.js").AccessSettings} */ settings
        ) => {
          const saveEpoch = shellState.accessSettingsAuthEpoch;
          const saveOwnerId = playerController.getAuthenticatedUserId();
          const continuity = await loadAccessSettingsContinuity();
          if (!continuity) {
            return {
              close: false,
              message: "Settings sync is unavailable. Try again."
            };
          }
          shellState.loadedAccessSettingsContinuity = continuity;
          while (shellState.accessSettingsSelectPromise) {
            await shellState.accessSettingsSelectPromise;
          }
          const userId = playerController.auth()
            ? playerController.getAuthenticatedUserId() ?? ""
            : "";
          if (userId && shellState.syncedAccessSettingsUserId !== userId) {
            await selectAccessSettingsUser(continuity, userId);
          }
          while (shellState.accessSettingsSelectPromise) {
            await shellState.accessSettingsSelectPromise;
          }
          if (
            saveEpoch !== shellState.accessSettingsAuthEpoch ||
            saveOwnerId !== playerController.getAuthenticatedUserId()
          ) {
            const changed =
              "Your Explorer account changed while saving Access Settings. Review your settings and try again.";
            announce(changed);
            showEvent(changed);
            return {
              close: false,
              message: changed
            };
          }
          return continuity.save(settings);
        }
      },
      elements.settingsButton
    );
  });
}

export {
  authorizeRunLocator,
  canOpenStartChoice,
  canStartAnotherLabyrinth,
  handleAuthenticationChange,
  initAccessAuthListeners,
  loadAccessSettingsContinuity,
  renderAccessSettings,
  reportRunAccessCheckFailed,
  requestDemoAccount,
  resolveLifetimeReturn,
  resumePendingRun,
  selectAccessSettingsUser,
  setAccessAuthHooks,
  showDemoAccountGate,
  syncDemoAccountAction
};
